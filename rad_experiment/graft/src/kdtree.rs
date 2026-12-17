//! Nearest point by centre, over a fixed set.
use glam::Vec3A;

pub struct KdTree(Vec<(Vec3A, usize)>);

impl KdTree {
    /// Each half is ordered around its median on one axis, in place.
    pub fn new(mut points: Vec<(Vec3A, usize)>) -> Self {
        fn build(p: &mut [(Vec3A, usize)], axis: usize) {
            if p.len() < 2 {
                return;
            }
            let mid = p.len() / 2;
            p.select_nth_unstable_by(mid, |a, b| a.0[axis].total_cmp(&b.0[axis]));
            let (left, right) = p.split_at_mut(mid);
            build(left, (axis + 1) % 3);
            build(&mut right[1..], (axis + 1) % 3);
        }
        build(&mut points, 0);
        Self(points)
    }

    /// The nearest point's id and its distance; `None` when there are none.
    pub fn nearest(&self, q: Vec3A) -> Option<(usize, f32)> {
        fn search(p: &[(Vec3A, usize)], axis: usize, q: Vec3A, best: &mut (usize, f32)) {
            if p.is_empty() {
                return;
            }
            let mid = p.len() / 2;
            let d2 = (p[mid].0 - q).length_squared();
            if d2 < best.1 {
                *best = (p[mid].1, d2);
            }
            let off = q[axis] - p[mid].0[axis];
            let (near, far) = if off < 0.0 { (&p[..mid], &p[mid + 1..]) } else { (&p[mid + 1..], &p[..mid]) };
            search(near, (axis + 1) % 3, q, best);
            if off * off < best.1 {
                search(far, (axis + 1) % 3, q, best);
            }
        }
        let mut best = (usize::MAX, f32::INFINITY);
        search(&self.0, 0, q, &mut best);
        (best.0 != usize::MAX).then_some((best.0, best.1.sqrt()))
    }
}
