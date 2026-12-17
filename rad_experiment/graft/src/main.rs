//! `graft <aerial dir> <merged dir> <out dir> <tile> [options]`: see `spec.md`.
mod graft;
mod kdtree;

use std::{fs, path::Path};

use anyhow::{bail, ensure, Context, Result};
use graft::{check_tree, graft, Options};
use spark_lib::{
    decoder::ChunkReceiver,
    gsplat::GsplatArray,
    rad::{RadDecoder, RadEncoder},
    tsplat::TsplatArray,
};

/// The chunk files a `.rad` header names, with their sizes.
fn chunks(header: &[u8]) -> Result<Vec<(String, usize)>> {
    ensure!(header.len() >= 8 && &header[..4] == b"RAD0", "not a RAD header");
    let len = u32::from_le_bytes(header[4..8].try_into()?) as usize;
    let meta: serde_json::Value = serde_json::from_slice(header.get(8..8 + len).context("a short RAD header")?)?;
    let list = meta["chunks"].as_array().context("no chunks in the RAD header")?;
    list.iter()
        .map(|c| {
            let name = c["filename"].as_str().context("an unchunked RAD")?;
            let bytes = c["bytes"].as_u64().context("a chunk without a size")?;
            Ok((name.to_owned(), bytes as usize))
        })
        .collect()
}

fn read(dir: &Path, tile: &str) -> Result<GsplatArray> {
    let path = dir.join(format!("{tile}-lod.rad"));
    let header = fs::read(&path).with_context(|| format!("reading {}", path.display()))?;
    let mut decoder = RadDecoder::new(GsplatArray::new());
    decoder.push(&header)?;
    for (name, bytes) in chunks(&header)? {
        let chunk = fs::read(dir.join(&name)).with_context(|| format!("reading {name}"))?;
        ensure!(chunk.len() == bytes, "{name} is {} bytes, not {bytes}", chunk.len());
        decoder.push(&chunk)?;
    }
    decoder.finish()?;
    let tree = decoder.into_splats();
    ensure!(tree.max_sh_degree == 0, "{}: spherical harmonics are not supported", path.display());
    Ok(tree)
}

fn main() -> Result<()> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [aerial, merged, out, tile, rest @ ..] = args.as_slice() else {
        bail!("usage: graft <aerial> <merged> <out> <tile> [options]")
    };
    let mut o = Options { cut: 0.2, top: 8.0, aerial_dz: -0.12, tint: false };
    let mut it = rest.iter();
    while let Some(a) = it.next() {
        let mut number = || -> Result<f32> {
            let v = it.next().and_then(|v| v.parse::<f32>().ok()).filter(|v| v.is_finite());
            v.with_context(|| format!("{a} needs a number"))
        };
        match a.as_str() {
            "--cut" => o.cut = number()?,
            "--top" => o.top = number()?,
            "--aerial-dz" => o.aerial_dz = number()?,
            "--tint" => o.tint = true,
            _ => bail!("unknown option {a}"),
        }
    }
    ensure!(o.cut > 0.0 && o.top > o.cut, "--cut must be positive and under --top");

    let (a, m) = (read(Path::new(aerial), tile)?, read(Path::new(merged), tile)?);
    let (tree, r) = graft(&a, &m, &o)?;
    check_tree(&tree)?;
    let report = serde_json::to_string_pretty(&serde_json::json!({
        "tile": tile, "spark_tag": "v2.4.0",
        "cut": o.cut, "top": o.top, "aerial_dz": o.aerial_dz, "tint": o.tint,
        "aerial_top": r.aerial_top, "joints": r.joints,
        "merged_leaves": r.merged_leaves, "blanks": r.blanks, "max_children": r.max_children, "nodes": r.nodes,
    }))?;

    let out = Path::new(out);
    let mut header = Vec::new();
    let mut encoder = RadEncoder::new(tree);
    encoder.resolve_encoding();
    let mut encoder = encoder.with_comment(report.clone());
    for (name, bytes) in encoder.encode_with_chunks(&mut header, &format!("{tile}-lod-"))? {
        fs::write(out.join(name), bytes)?;
    }
    fs::write(out.join(format!("{tile}-lod.rad")), &header)?;

    // Read back what was written: the files, their sizes and the tree.
    let back = read(out, tile)?;
    ensure!(back.len() == r.nodes, "wrote {} nodes, read back {}", r.nodes, back.len());
    check_tree(&back)?;
    fs::write(out.join("report.json"), format!("{report}\n"))?;
    println!("{report}");
    Ok(())
}
