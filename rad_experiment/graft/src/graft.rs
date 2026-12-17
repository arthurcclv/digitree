//! The graft of `spec.md`: aerial above, merged's leaves below.
use anyhow::{bail, Result};
use glam::{Quat, Vec3A};
use smallvec::SmallVec;
use spark_lib::{
    gsplat::{Gsplat, GsplatArray},
    tsplat::{Tsplat, TsplatArray, TsplatMut},
};

use crate::kdtree::KdTree;

/// A blank retires a joint that no merged leaf is attached to.
const BLANK_SCALE_M: f32 = 1.0e-4;
const MAX_CHILDREN: usize = 65_535;

pub struct Options {
    pub cut: f32,
    pub top: f32,
    pub aerial_dz: f32,
    pub tint: bool,
}

#[derive(Debug, Default, PartialEq)]
pub struct Report {
    pub aerial_top: usize,
    pub joints: usize,
    pub merged_leaves: usize,
    pub blanks: usize,
    pub max_children: usize,
    pub nodes: usize,
}

/// Spark's traversal size of a decoded, LoD-encoded splat (`encode_lod_tree`).
pub fn size(s: &Gsplat) -> f32 {
    let scales = s.scales();
    let opacity = s.opacity();
    let expansion = if opacity <= 1.0 { 1.0 } else { 1.0 + 0.7 * (opacity * 4.0 - 4.0) };
    2.0 * expansion * (scales.x + scales.y + scales.z) / 3.0
}

fn morton(p: Vec3A, min: Vec3A, extent: f32) -> u64 {
    let q = ((p - min) / extent * 2_097_151.0).clamp(Vec3A::ZERO, Vec3A::splat(2_097_151.0));
    let mut code = 0u64;
    for bit in 0..21 {
        for axis in 0..3 {
            code |= ((q[axis] as u64 >> bit) & 1) << (3 * bit + axis);
        }
    }
    code
}

fn range(start: usize, count: usize) -> Result<SmallVec<[usize; 4]>> {
    if count > MAX_CHILDREN {
        bail!("a node would have {count} children, over {MAX_CHILDREN}");
    }
    Ok((start..start + count).collect())
}

enum Child {
    Top(usize),
    Joint(usize),
}

/// Cut and thin. The kept aerial nodes, parents first, each with its kept
/// children; and the joints, by aerial index.
fn cut(aerial: &GsplatArray, o: &Options) -> (Vec<(usize, Vec<Child>)>, Vec<usize>) {
    let mut top: Vec<(usize, Vec<Child>)> = vec![(0, Vec::new())];
    let mut joints = Vec::new();
    // (aerial node, its nearest kept ancestor's position in `top`)
    let mut stack: Vec<(usize, usize)> = aerial.children[0].iter().map(|&c| (c, 0)).collect();
    while let Some((i, parent)) = stack.pop() {
        let children = &aerial.children[i];
        let s = size(aerial.get(i));
        if children.is_empty() || s <= o.cut {
            top[parent].1.push(Child::Joint(joints.len()));
            joints.push(i);
            continue;
        }
        let keeper = if s > o.top {
            let here = top.len();
            top.push((i, Vec::new()));
            top[parent].1.push(Child::Top(here));
            here
        } else {
            parent
        };
        stack.extend(children.iter().map(|&c| (c, keeper)));
    }
    (top, joints)
}

pub fn graft(aerial: &GsplatArray, merged: &GsplatArray, o: &Options) -> Result<(GsplatArray, Report)> {
    if aerial.len() < 2 || merged.len() == 0 {
        bail!("an input tree is empty, or aerial is a single node");
    }
    let shift = Vec3A::new(0.0, 0.0, o.aerial_dz);
    let at = |i: usize| aerial.get(i).center() + shift;
    let (top, joints) = cut(aerial, o);

    let leaves: Vec<usize> = (0..merged.len()).filter(|&i| merged.children[i].is_empty()).collect();
    let joint_index = KdTree::new(joints.iter().enumerate().map(|(j, &i)| (at(i), j)).collect());
    let mut attached: Vec<Vec<u32>> = vec![Vec::new(); joints.len()];
    for &leaf in &leaves {
        let (joint, _) = joint_index.nearest(merged.get(leaf).center()).expect("there are joints");
        attached[joint].push(leaf as u32);
    }

    // Joints in Morton order, so one chunk covers one small area.
    let (mut min, mut max) = (Vec3A::INFINITY, Vec3A::NEG_INFINITY);
    for &i in &joints {
        min = min.min(at(i));
        max = max.max(at(i));
    }
    let extent = (max - min).max_element().max(1.0e-6);
    let code = |j: &usize| (morton(at(joints[*j]), min, extent), *j);

    let aerial_splat = |i: usize| {
        let s = aerial.get(i);
        let rgb = if o.tint { Vec3A::new(1.0, 0.0, 1.0) } else { s.rgb() };
        let mut s = s.clone();
        let mut edit = &mut s;
        edit.set_center(at(i));
        edit.set_rgb(rgb);
        s
    };
    let mut report = Report { aerial_top: top.len(), joints: joints.len(), merged_leaves: leaves.len(), ..Default::default() };
    let mut out = GsplatArray::new_capacity(top.len() + joints.len() + leaves.len(), 0);
    let push = |out: &mut GsplatArray, s: Gsplat| {
        out.splats.push(s);
        out.children.push(SmallVec::new());
    };

    // The top, breadth first, so that a node's children are consecutive.
    let mut place = vec![0usize; joints.len()];
    let mut queue = std::collections::VecDeque::from([(0usize, 0usize)]);
    push(&mut out, aerial_splat(top[0].0));
    while let Some((t, position)) = queue.pop_front() {
        let start = out.len();
        let mut ends = Vec::new();
        for c in &top[t].1 {
            match c {
                Child::Top(n) => {
                    queue.push_back((*n, out.len()));
                    push(&mut out, aerial_splat(top[*n].0));
                }
                Child::Joint(j) => ends.push(*j),
            }
        }
        ends.sort_by_cached_key(code);
        for j in ends {
            place[j] = out.len();
            push(&mut out, aerial_splat(joints[j]));
        }
        let count = out.len() - start;
        out.children[position] = range(start, count)?;
        report.max_children = report.max_children.max(count);
    }

    let mut order: Vec<usize> = (0..joints.len()).collect();
    order.sort_by_cached_key(code);
    for j in order {
        let start = out.len();
        if !attached[j].is_empty() {
            for &leaf in &attached[j] {
                push(&mut out, merged.get(leaf as usize).clone());
            }
        } else {
            push(&mut out, Gsplat::new(at(joints[j]), 0.0, Vec3A::ZERO, Vec3A::splat(BLANK_SCALE_M), Quat::IDENTITY));
            report.blanks += 1;
        }
        let count = out.len() - start;
        out.children[place[j]] = range(start, count)?;
        report.max_children = report.max_children.max(count);
    }
    report.nodes = out.len();
    Ok((out, report))
}

/// Every node is reached from the root exactly once, or an error.
pub fn check_tree(t: &GsplatArray) -> Result<()> {
    let mut seen = vec![false; t.len()];
    let mut stack = vec![0];
    while let Some(i) = stack.pop() {
        if std::mem::replace(&mut seen[i], true) {
            bail!("node {i} is reached twice");
        }
        stack.extend(t.children[i].iter().copied());
    }
    match seen.iter().position(|s| !s) {
        Some(i) => bail!("node {i} is unreachable"),
        None => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const RED: Vec3A = Vec3A::new(0.9, 0.1, 0.1);
    const BLUE: Vec3A = Vec3A::new(0.1, 0.1, 0.9);

    /// `(x, size, children)`: round splats along x, at opacity 0.5.
    fn tree(rgb: Vec3A, nodes: &[(f32, f32, &[usize])]) -> GsplatArray {
        let mut t = GsplatArray::new_capacity(nodes.len(), 0);
        for (x, size, children) in nodes {
            t.splats.push(Gsplat::new(Vec3A::new(*x, 0.0, 0.0), 0.5, rgb, Vec3A::splat(size / 2.0), Quat::IDENTITY));
            t.children.push(children.iter().copied().collect());
        }
        t
    }
    fn opts() -> Options {
        Options { cut: 0.2, top: 8.0, aerial_dz: 0.0, tint: false }
    }
    /// A root; a 1 m node, dropped by `top`, over a 0.1 m joint with a leaf
    /// below it; and a big leaf, a joint too.
    fn aerial() -> GsplatArray {
        tree(RED, &[(0.0, 20.0, &[1, 2]), (0.0, 1.0, &[3]), (10.0, 0.5, &[]), (0.0, 0.1, &[4]), (0.0, 0.05, &[])])
    }

    #[test]
    fn aerial_above_and_every_merged_leaf_below() {
        let merged = tree(BLUE, &[(5.0, 20.0, &[1, 2, 3]), (0.1, 0.01, &[]), (0.2, 0.02, &[]), (10.1, 0.03, &[])]);
        let (t, r) = graft(&aerial(), &merged, &opts()).unwrap();
        check_tree(&t).unwrap();
        assert_eq!((r.aerial_top, r.joints, r.merged_leaves, r.blanks), (1, 2, 3, 0));
        assert_eq!((r.nodes, t.len()), (6, 6));
        let mut found = 0;
        for i in 0..t.len() {
            if t.get(i).rgb().x < 0.5 {
                assert!(t.children[i].is_empty());
                let source = (1..4).map(|m| merged.get(m)).find(|s| s.center == t.get(i).center).expect("a merged leaf");
                assert_eq!(format!("{source:?}"), format!("{:?}", t.get(i)));
                found += 1;
            }
        }
        assert_eq!(found, 3);
        let joint = (0..t.len()).find(|&i| (size(t.get(i)) - 0.1).abs() < 0.001).unwrap();
        assert_eq!(t.children[joint].len(), 2);
    }

    #[test]
    fn every_childless_joint_is_blanked() {
        // 0.6 is nearest to the joint at 0.5; 50.0 is far from any merged leaf.
        let a = tree(RED, &[(0.0, 20.0, &[1, 2, 3]), (0.0, 0.1, &[]), (0.5, 0.1, &[]), (50.0, 0.1, &[])]);
        let (t, r) = graft(&a, &tree(BLUE, &[(0.6, 0.01, &[])]), &opts()).unwrap();
        check_tree(&t).unwrap();
        assert_eq!((r.merged_leaves, r.blanks, r.nodes), (1, 2, 7));
        let blanks: Vec<_> = t.splats.iter().filter(|s| s.opacity() == 0.0).collect();
        assert_eq!(blanks.len(), 2);
        assert!(blanks.iter().all(|s| size(s) < 0.001));
        // So no aerial node is left without children.
        assert!((0..t.len()).all(|i| t.get(i).rgb().x < 0.5 || !t.children[i].is_empty()));
    }

    #[test]
    fn dz_and_tint_change_aerial_only() {
        let merged = tree(BLUE, &[(0.1, 0.01, &[]), ]);
        let (t, _) = graft(&aerial(), &merged, &Options { aerial_dz: -0.12, tint: true, ..opts() }).unwrap();
        let aerial_nodes = t.splats.iter().filter(|s| s.center.z == -0.12 && s.opacity() > 0.0);
        assert_eq!(aerial_nodes.clone().count(), 3);
        assert!(aerial_nodes.clone().all(|s| s.rgb() == Vec3A::new(1.0, 0.0, 1.0)));
        assert!(t.splats.iter().any(|s| format!("{s:?}") == format!("{:?}", merged.get(0))));
    }

    #[test]
    fn a_node_larger_than_top_is_kept() {
        let (t, r) = graft(&aerial(), &tree(BLUE, &[(0.1, 0.01, &[])]), &Options { top: 0.9, ..opts() }).unwrap();
        check_tree(&t).unwrap();
        assert_eq!(r.aerial_top, 2);
    }

    #[test]
    fn too_many_children_fails() {
        let mut merged = tree(BLUE, &[(0.0, 20.0, &[])]);
        merged.children[0] = (1..=MAX_CHILDREN + 1).collect();
        for _ in 0..=MAX_CHILDREN {
            merged.splats.push(Gsplat::new(Vec3A::ZERO, 0.5, BLUE, Vec3A::splat(0.01), Quat::IDENTITY));
            merged.children.push(SmallVec::new());
        }
        let error = graft(&aerial(), &merged, &opts()).err().unwrap().to_string();
        assert!(error.contains("65536 children"), "{error}");
    }
}
