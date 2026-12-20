//! Triangle meshes for CAD-derived geometry: STL import (binary and ASCII) and a
//! bounding-volume hierarchy for ray intersection.
use crate::math::*;
use std::path::Path;

#[derive(Clone, Copy, Debug)]
pub struct Triangle {
    pub v: [V3; 3],
    /// Position in the original triangle list (used to break ties on shared edges).
    pub id: usize,
}

#[derive(Clone, Copy, Debug)]
struct Aabb {
    lo: V3,
    hi: V3,
}

impl Aabb {
    fn empty() -> Aabb {
        Aabb { lo: V3::repeat(f64::INFINITY), hi: V3::repeat(f64::NEG_INFINITY) }
    }
    fn grow(&mut self, p: &V3) {
        self.lo = self.lo.inf(p);
        self.hi = self.hi.sup(p);
    }
    fn hit(&self, o: &V3, inv_d: &V3, t_max: f64) -> bool {
        let mut t0 = f64::NEG_INFINITY;
        let mut t1 = t_max;
        for a in 0..3 {
            let (mut ta, mut tb) = ((self.lo[a] - o[a]) * inv_d[a], (self.hi[a] - o[a]) * inv_d[a]);
            if ta > tb {
                std::mem::swap(&mut ta, &mut tb);
            }
            t0 = t0.max(ta);
            t1 = t1.min(tb);
            // slack so a ray grazing a box corner or edge is not rejected by rounding
            if t0 > t1 + 1e-9 * (1.0 + t1.abs()) {
                return false;
            }
        }
        true
    }
}

#[derive(Clone, Debug)]
enum Node {
    Leaf { bb: Aabb, start: usize, len: usize },
    Inner { bb: Aabb, left: usize, right: usize },
}

/// Triangle mesh with a median-split BVH.
#[derive(Clone, Debug)]
pub struct Mesh {
    pub tris: Vec<Triangle>,
    nodes: Vec<Node>,
}

impl Mesh {
    pub fn new(mut tris: Vec<Triangle>) -> Mesh {
        for (i, t) in tris.iter_mut().enumerate() {
            t.id = i;
        }
        let mut nodes = Vec::new();
        if !tris.is_empty() {
            let n = tris.len();
            Self::build(&mut tris, 0, n, &mut nodes);
        }
        Mesh { tris, nodes }
    }

    fn build(tris: &mut [Triangle], start: usize, len: usize, nodes: &mut Vec<Node>) -> usize {
        let mut bb = Aabb::empty();
        let mut cb = Aabb::empty();
        for t in &tris[start..start + len] {
            for v in &t.v {
                bb.grow(v);
            }
            cb.grow(&((t.v[0] + t.v[1] + t.v[2]) / 3.0));
        }
        let idx = nodes.len();
        if len <= 4 {
            nodes.push(Node::Leaf { bb, start, len });
            return idx;
        }
        let ext = cb.hi - cb.lo;
        let axis = if ext.x >= ext.y && ext.x >= ext.z { 0 } else if ext.y >= ext.z { 1 } else { 2 };
        tris[start..start + len].sort_by(|a, b| {
            let ca = a.v[0][axis] + a.v[1][axis] + a.v[2][axis];
            let cb = b.v[0][axis] + b.v[1][axis] + b.v[2][axis];
            ca.partial_cmp(&cb).unwrap_or(std::cmp::Ordering::Equal)
        });
        nodes.push(Node::Leaf { bb, start, len }); // placeholder
        let half = len / 2;
        let left = Self::build(tris, start, half, nodes);
        let right = Self::build(tris, start + half, len - half, nodes);
        nodes[idx] = Node::Inner { bb, left, right };
        idx
    }

    /// Build from a flat list of triangles, nine coordinates each.
    pub fn from_flat(tris: &[[f64; 9]]) -> Mesh {
        Mesh::new(tris.iter().map(|t| Triangle { v: [V3::new(t[0], t[1], t[2]), V3::new(t[3], t[4], t[5]), V3::new(t[6], t[7], t[8])], id: 0 }).collect())
    }

    /// The BVH as flat nodes, depth first from the root: `(lo, hi, first triangle, count, children)`, the
    /// children `None` for a leaf. Leaves index [`Mesh::tris`], which is in BVH order.
    pub fn flat_nodes(&self) -> Vec<([f64; 3], [f64; 3], usize, usize, Option<(usize, usize)>)> {
        self.nodes
            .iter()
            .map(|n| match n {
                Node::Leaf { bb, start, len } => ([bb.lo.x, bb.lo.y, bb.lo.z], [bb.hi.x, bb.hi.y, bb.hi.z], *start, *len, None),
                Node::Inner { bb, left, right } => ([bb.lo.x, bb.lo.y, bb.lo.z], [bb.hi.x, bb.hi.y, bb.hi.z], 0, 0, Some((*left, *right))),
            })
            .collect()
    }

    /// Axis-aligned bounds `(min, max)`.
    pub fn bounds(&self) -> (V3, V3) {
        let mut lo = V3::repeat(f64::INFINITY);
        let mut hi = V3::repeat(f64::NEG_INFINITY);
        for t in &self.tris {
            for v in &t.v {
                lo = lo.inf(v);
                hi = hi.sup(v);
            }
        }
        (lo, hi)
    }

    /// Nearest intersection with `t > t_min`: returns `(t, geometric unit normal)`.
    /// When a ray meets a shared edge or vertex, the triangle that comes first in
    /// the original list wins, so the result does not depend on the BVH layout.
    pub fn intersect(&self, o: &V3, d: &V3, t_min: f64) -> Option<(f64, V3)> {
        if self.nodes.is_empty() {
            return None;
        }
        let inv_d = V3::new(1.0 / d.x, 1.0 / d.y, 1.0 / d.z);
        let mut best: Option<(f64, V3, usize)> = None;
        let mut stack = vec![0usize];
        while let Some(i) = stack.pop() {
            let t_max = best.map(|b| b.0 * (1.0 + 1e-12) + 1e-12).unwrap_or(f64::INFINITY);
            match &self.nodes[i] {
                Node::Leaf { bb, start, len } => {
                    if !bb.hit(o, &inv_d, t_max) {
                        continue;
                    }
                    for tri in &self.tris[*start..*start + *len] {
                        // Möller–Trumbore
                        let e1 = tri.v[1] - tri.v[0];
                        let e2 = tri.v[2] - tri.v[0];
                        let p = d.cross(&e2);
                        let det = e1.dot(&p);
                        if det.abs() < 1e-14 {
                            continue;
                        }
                        let inv = 1.0 / det;
                        let s = o - tri.v[0];
                        let u = s.dot(&p) * inv;
                        if !(-1e-12..=1.0 + 1e-12).contains(&u) {
                            continue;
                        }
                        let q = s.cross(&e1);
                        let v = d.dot(&q) * inv;
                        if v < -1e-12 || u + v > 1.0 + 1e-12 {
                            continue;
                        }
                        let t = e2.dot(&q) * inv;
                        let better = match best {
                            None => true,
                            Some((bt, _, bid)) => {
                                let tol = 1e-12 * (1.0 + bt.abs());
                                t < bt - tol || ((t - bt).abs() <= tol && tri.id < bid)
                            }
                        };
                        if t > t_min && better {
                            best = Some((t, e1.cross(&e2).normalize(), tri.id));
                        }
                    }
                }
                Node::Inner { bb, left, right } => {
                    if bb.hit(o, &inv_d, t_max) {
                        stack.push(*left);
                        stack.push(*right);
                    }
                }
            }
        }
        best.map(|b| (b.0, b.1))
    }

    /// Load an STL file (binary or ASCII).
    pub fn from_stl(path: impl AsRef<Path>) -> Result<Mesh, String> {
        let bytes = std::fs::read(path.as_ref()).map_err(|e| e.to_string())?;
        Self::from_stl_bytes(&bytes)
    }

    pub fn from_stl_bytes(bytes: &[u8]) -> Result<Mesh, String> {
        // Binary STL: 80-byte header, u32 count, 50 bytes per triangle.
        if bytes.len() >= 84 {
            let n = u32::from_le_bytes([bytes[80], bytes[81], bytes[82], bytes[83]]) as usize;
            if bytes.len() == 84 + 50 * n {
                let f = |o: usize| f32::from_le_bytes([bytes[o], bytes[o + 1], bytes[o + 2], bytes[o + 3]]) as f64;
                let mut tris = Vec::with_capacity(n);
                for i in 0..n {
                    let b = 84 + 50 * i + 12;
                    let v = |k: usize| V3::new(f(b + 12 * k), f(b + 12 * k + 4), f(b + 12 * k + 8));
                    tris.push(Triangle { v: [v(0), v(1), v(2)], id: 0 });
                }
                return Ok(Mesh::new(tris));
            }
        }
        let text = std::str::from_utf8(bytes).map_err(|_| "not a valid STL file".to_string())?;
        let mut verts = vec![];
        for line in text.lines() {
            let t = line.trim();
            if let Some(rest) = t.strip_prefix("vertex") {
                let v: Vec<f64> = rest.split_whitespace().filter_map(|x| x.parse().ok()).collect();
                if v.len() == 3 {
                    verts.push(V3::new(v[0], v[1], v[2]));
                }
            }
        }
        if verts.is_empty() || verts.len() % 3 != 0 {
            return Err("no triangles found in STL".into());
        }
        Ok(Mesh::new(verts.chunks(3).map(|c| Triangle { v: [c[0], c[1], c[2]], id: 0 }).collect()))
    }
}
