use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use tauri::Manager;
use tauri::Emitter;
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

// ═══════════════════════════════════════════════════════════════════
// Shared Utilities
// ═══════════════════════════════════════════════════════════════════

/// Round a value to eliminate floating-point noise.
/// Snaps values that are very close to nice decimals (0.01 increments).
fn round_nav(x: f64) -> f64 {
    // First, round to 6 decimal places to eliminate FP noise
    let r = (x * 1e6).round() / 1e6;
    // Snap to nearest 0.01 if very close (within 0.005)
    let snapped = (r * 100.0).round() / 100.0;
    if (snapped - r).abs() < 0.005 {
        snapped
    } else {
        r
    }
}

// ═══════════════════════════════════════════════════════════════════
// Trapezoid Solver
// ═══════════════════════════════════════════════════════════════════

#[derive(Debug, Deserialize)]
pub struct TrapezoidInput {
    a: Option<f64>,
    b: Option<f64>,
    h: Option<f64>,
    c: Option<f64>,
    delta: Option<f64>,
    gamma: Option<f64>,
}

#[derive(Debug, Serialize, Clone)]
pub struct TrapezoidResult {
    a: f64,
    b: f64,
    h: f64,
    c: f64,
    delta: f64,
    gamma: f64,
    x: f64,
    theta: f64,
}

pub fn solve_trapezoid_inner(input: &TrapezoidInput) -> Result<TrapezoidResult, String> {
    let mut a = input.a;
    let mut b = input.b;
    let mut h = input.h;
    let mut c = input.c;
    let mut delta = input.delta;
    let mut gamma = input.gamma;

    let known_count = [&a, &b, &h, &c, &delta, &gamma]
        .iter()
        .filter(|v| v.is_some())
        .count();
    if known_count < 3 {
        return Err("至少需要输入3个参数才能求解".to_string());
    }

    for (name, val) in [("a", a), ("b", b), ("h", h), ("c", c), ("δ", delta), ("γ", gamma)] {
        if let Some(v) = val {
            if v <= 0.0 {
                return Err(format!("{} 必须为正数", name));
            }
        }
    }

    if let (Some(d), Some(g)) = (delta, gamma) {
        if (d + g - 180.0).abs() > 1.0 {
            return Err("δ + γ 必须等于 180°（同旁内角互补）".to_string());
        }
    }
    if delta.is_some() && gamma.is_none() {
        gamma = delta.map(|d| 180.0 - d);
    }
    if gamma.is_some() && delta.is_none() {
        delta = gamma.map(|g| 180.0 - g);
    }

    let mut theta: Option<f64> = None;
    #[allow(unused_assignments)]
    let mut a_larger: Option<bool> = None;

    if let Some(d) = delta {
        if d <= 90.0 {
            theta = Some(d);
            a_larger = Some(false);
        } else {
            theta = Some(180.0 - d);
            a_larger = Some(true);
        }
    }

    let mut x: Option<f64> = None;

    if a.is_some() && b.is_some() {
        let av = a.unwrap();
        let bv = b.unwrap();
        x = Some((av - bv).abs());
        a_larger = Some(av > bv);
        let xv = x.unwrap();
        if xv < 1e-6 {
            theta = Some(90.0);
        } else {
            if theta.is_none() && h.is_some() {
                theta = Some(h.unwrap().atan2(xv).to_degrees());
            }
            if theta.is_none() && c.is_some() {
                let cv = c.unwrap();
                if cv < xv - 1e-6 {
                    return Err("斜边 c 不能小于 |a - b|".to_string());
                }
                theta = Some((xv / cv).min(1.0).acos().to_degrees());
            }
        }
    } else if a.is_some() || b.is_some() {
        if let (Some(th), Some(hv)) = (theta, h) {
            let t = th.to_radians().tan();
            if t.abs() < 1e-10 {
                return Err("θ 接近 0°，无法计算水平偏移".to_string());
            }
            x = Some(hv / t);
        } else if let (Some(th), Some(cv)) = (theta, c) {
            x = Some(cv * th.to_radians().cos());
        } else if let (Some(hv), Some(cv)) = (h, c) {
            let xs = cv * cv - hv * hv;
            if xs < -1e-6 {
                return Err("c 不能小于 h".to_string());
            }
            x = Some(xs.max(0.0).sqrt());
            let xv = x.unwrap();
            if xv < 1e-6 {
                theta = Some(90.0);
            } else {
                theta = Some(hv.atan2(xv).to_degrees());
            }
            if a_larger.is_none() {
                a_larger = Some(false);
            }
        }
        if let (Some(xv), Some(al)) = (x, a_larger) {
            if a.is_some() {
                b = Some(if al { a.unwrap() - xv } else { a.unwrap() + xv });
            } else {
                a = Some(if al { b.unwrap() + xv } else { b.unwrap() - xv });
            }
        }
    }

    if a.is_none() || b.is_none() || theta.is_none() {
        return Err("参数不足或矛盾，无法求解（至少需要3个有效参数）".to_string());
    }

    let av = a.unwrap();
    let bv = b.unwrap();
    let mut th = theta.unwrap();
    x = Some((av - bv).abs());
    let xv = x.unwrap();

    if xv < 1e-6 {
        th = 90.0;
        delta = Some(90.0);
        gamma = Some(90.0);
        if h.is_none() {
            return Err("矩形情况下需要提供高度 h".to_string());
        }
        c = h;
    } else {
        if h.is_none() {
            h = Some(xv * th.to_radians().tan());
        }
        if c.is_none() {
            let ct = th.to_radians().cos();
            if ct.abs() < 1e-10 {
                return Err("θ ≈ 90°，无法计算斜边 c".to_string());
            }
            c = Some(xv / ct);
        }
        let al = av > bv;
        delta = Some(if al { 180.0 - th } else { th });
        gamma = Some(if al { th } else { 180.0 - th });
    }

    let hv = h.unwrap();
    let cv = c.unwrap();
    if hv <= 0.0 || av <= 0.0 || bv <= 0.0 || cv <= 0.0 {
        return Err("求解结果存在非正值，请检查输入".to_string());
    }

    Ok(TrapezoidResult {
        a: round_nav(av), b: round_nav(bv), h: round_nav(hv), c: round_nav(cv),
        delta: round_nav(delta.unwrap()), gamma: round_nav(gamma.unwrap()),
        x: round_nav(x.unwrap()), theta: round_nav(th),
    })
}

// ═══════════════════════════════════════════════════════════════════
// Hoof (猪蹄形) Solver
// ═══════════════════════════════════════════════════════════════════

#[derive(Debug, Deserialize)]
pub struct HoofInput {
    w: Option<f64>,     // top width (edge 5→3)
    l12: Option<f64>,   // bottom width (edge 1→2), if None defaults to w (rectangular)
    h: Option<f64>,     // left vertical height (edge 1→5)
    l34: Option<f64>,
    l24: Option<f64>,
    a3: Option<f64>,
    a4: Option<f64>,
    a2: Option<f64>,
}

#[derive(Debug, Serialize, Clone)]
pub struct HoofResult {
    w: f64,     // top width (edge 5→3)
    l12: f64,   // bottom width (edge 1→2)
    h: f64,     // left vertical height (edge 1→5)
    l23: f64,   // right side length (edge 2→3), vertical in rectangular, slanted in trapezoidal
    l34: f64,
    l24: f64,
    a3: f64,
    a4: f64,
    a2: f64,
    // Computed vertex coordinates (math coords, y-up)
    x4: f64,
    y4: f64,
}

/// Iterative triangle solver using law of sines and cosines
/// Triangle vertices: 2, 3, 4
/// Sides: l23 = side 2-3, L34 = side 3-4, L24 = side 2-4
/// Angles: a3 = angle at vertex 3, a4 = angle at vertex 4, a2 = angle at vertex 2
fn solve_triangle(
    l23: Option<f64>,
    l34: Option<f64>,
    l24: Option<f64>,
    a3: Option<f64>,
    a4: Option<f64>,
    a2: Option<f64>,
) -> (Option<f64>, Option<f64>, Option<f64>, Option<f64>, Option<f64>, Option<f64>) {
    let mut l23 = l23;
    let mut l34 = l34;
    let mut l24 = l24;
    let mut a3 = a3;
    let mut a4 = a4;
    let mut a2 = a2;

    let mut changed = true;
    let max_iter = 20;
    let mut iter = 0;

    while changed && iter < max_iter {
        changed = false;
        iter += 1;

        // Angle sum: a2 + a3 + a4 = 180
        if a3.is_some() && a4.is_some() && a2.is_none() {
            let val = 180.0 - a3.unwrap() - a4.unwrap();
            if val > 0.0 {
                a2 = Some(val);
                changed = true;
            }
        }
        if a3.is_some() && a2.is_some() && a4.is_none() {
            let val = 180.0 - a3.unwrap() - a2.unwrap();
            if val > 0.0 {
                a4 = Some(val);
                changed = true;
            }
        }
        if a4.is_some() && a2.is_some() && a3.is_none() {
            let val = 180.0 - a4.unwrap() - a2.unwrap();
            if val > 0.0 {
                a3 = Some(val);
                changed = true;
            }
        }

        // Law of sines: ratio = side / sin(opposite_angle)
        let mut ratio: Option<f64> = None;
        if let (Some(a), Some(side)) = (a4, l23) {
            if a > 0.0 {
                ratio = Some(side / a.to_radians().sin());
            }
        } else if let (Some(a), Some(side)) = (a2, l34) {
            if a > 0.0 {
                ratio = Some(side / a.to_radians().sin());
            }
        } else if let (Some(a), Some(side)) = (a3, l24) {
            if a > 0.0 {
                ratio = Some(side / a.to_radians().sin());
            }
        }

        if let Some(r) = ratio {
            if r > 0.0 {
                // Compute missing sides from ratio
                if l23.is_none() {
                    if let Some(a) = a4 {
                        if a > 0.0 {
                            l23 = Some(r * a.to_radians().sin());
                            changed = true;
                        }
                    }
                }
                if l34.is_none() {
                    if let Some(a) = a2 {
                        if a > 0.0 {
                            l34 = Some(r * a.to_radians().sin());
                            changed = true;
                        }
                    }
                }
                if l24.is_none() {
                    if let Some(a) = a3 {
                        if a > 0.0 {
                            l24 = Some(r * a.to_radians().sin());
                            changed = true;
                        }
                    }
                }

                // Compute missing angles from ratio
                if a4.is_none() {
                    if let Some(side) = l23 {
                        let sin_val = (side / r).clamp(-1.0, 1.0);
                        a4 = Some(sin_val.asin().to_degrees());
                        changed = true;
                    }
                }
                if a2.is_none() {
                    if let Some(side) = l34 {
                        let sin_val = (side / r).clamp(-1.0, 1.0);
                        a2 = Some(sin_val.asin().to_degrees());
                        changed = true;
                    }
                }
                if a3.is_none() {
                    if let Some(side) = l24 {
                        let sin_val = (side / r).clamp(-1.0, 1.0);
                        a3 = Some(sin_val.asin().to_degrees());
                        changed = true;
                    }
                }
            }
        }
    }

    // Law of cosines fallbacks
    if let (Some(l23v), Some(l34v), Some(l24v)) = (l23, l34, l24) {
        if a4.is_none() && l34v > 0.0 && l24v > 0.0 {
            let cos_a4 = (l34v * l34v + l24v * l24v - l23v * l23v) / (2.0 * l34v * l24v + 1e-9);
            if cos_a4 >= -1.0 && cos_a4 <= 1.0 {
                a4 = Some(cos_a4.acos().to_degrees());
                let (nl23, nl34, nl24, na3, na4, na2) = solve_triangle(l23, l34, l24, a3, a4, a2);
                return (nl23, nl34, nl24, na3, na4, na2);
            }
        }
    }

    if let (Some(l23v), Some(l34v), Some(a3v)) = (l23, l34, a3) {
        if l24.is_none() {
            l24 = Some((l23v * l23v + l34v * l34v - 2.0 * l23v * l34v * a3v.to_radians().cos()).abs().sqrt());
            let (nl23, nl34, nl24, na3, na4, na2) = solve_triangle(l23, l34, l24, a3, a4, a2);
            return (nl23, nl34, nl24, na3, na4, na2);
        }
    }

    if let (Some(l23v), Some(l24v), Some(a2v)) = (l23, l24, a2) {
        if l34.is_none() {
            l34 = Some((l23v * l23v + l24v * l24v - 2.0 * l23v * l24v * a2v.to_radians().cos()).abs().sqrt());
            let (nl23, nl34, nl24, na3, na4, na2) = solve_triangle(l23, l34, l24, a3, a4, a2);
            return (nl23, nl34, nl24, na3, na4, na2);
        }
    }

    if let (Some(l34v), Some(l24v), Some(a4v)) = (l34, l24, a4) {
        if l23.is_none() {
            l23 = Some((l34v * l34v + l24v * l24v - 2.0 * l34v * l24v * a4v.to_radians().cos()).abs().sqrt());
            let (nl23, nl34, nl24, na3, na4, na2) = solve_triangle(l23, l34, l24, a3, a4, a2);
            return (nl23, nl34, nl24, na3, na4, na2);
        }
    }

    (l23, l34, l24, a3, a4, a2)
}

/// Geometry of the hoof (猪蹄形) shape:
///
/// Trapezoidal base version (L12 may differ from W):
/// ```text
///   5 ————————— 3       Top edge 5→3 = W
///   |         / |
///   |       /   |       Left side 1→5 = H (vertical, right angle at 1 and 5)
///   |     4     |       Right side 2→3 = L23 = sqrt((W-L12)² + H²)
///   |   /       |
///   | /         |
///   1 ————————— 2       Bottom edge 1→2 = L12
/// ```
///
/// When L12 = W (or L12 not provided), this reduces to the rectangular case
/// where L23 = H and side 2→3 is vertical.
///
/// Triangle 2-3-4 is solved using the iterative solver, then point 4
/// coordinates are computed by rotating the 3→2 direction vector clockwise
/// by angle a3.
pub fn solve_hoof_inner(input: &HoofInput) -> Result<HoofResult, String> {
    let is_trapezoidal = input.l12.is_some() && input.l12 != input.w;

    // Step 1: Compute L23 (side 2→3) for the triangle solver
    // Rectangular case (L12 = W): L23 = H (side 2→3 is vertical)
    // Trapezoidal case: L23 = sqrt((W - L12)² + H²)
    let l23_for_solver = if is_trapezoidal {
        match (input.w, input.l12, input.h) {
            (Some(w), Some(l12), Some(h)) => {
                let dx = w - l12;
                Some((dx * dx + h * h).sqrt())
            }
            _ => {
                // Can't compute L23 without W, L12, H all known.
                // Pass H as a best-effort placeholder (will be inaccurate for trapezoidal).
                input.h
            }
        }
    } else {
        // Rectangular: L23 = H
        input.h
    };

    // Step 2: Solve triangle 2-3-4
    let (l23_solved, l34_new, l24_new, a3_new, a4_new, a2_new) = solve_triangle(
        l23_for_solver, input.l34, input.l24, input.a3, input.a4, input.a2,
    );

    // Step 3: Determine final L12, W, H from inputs and solved values
    let final_l12 = if let Some(l12) = input.l12 {
        l12
    } else {
        // Default: L12 = W (rectangular case)
        input.w.unwrap_or_else(|| l23_solved.unwrap_or(0.0))
    };

    let final_w = if let Some(w) = input.w {
        w
    } else if is_trapezoidal {
        // Try to derive W from L23, H, L12
        if let (Some(l23), Some(h)) = (l23_solved, input.h) {
            let dx_sq = l23 * l23 - h * h;
            if dx_sq >= 0.0 {
                final_l12 + dx_sq.sqrt()
            } else {
                final_l12
            }
        } else {
            final_l12
        }
    } else {
        // Rectangular: W = L12
        final_l12
    };

    let final_h = if let Some(h) = input.h {
        h
    } else if let Some(l23) = l23_solved {
        // Derive H from L23, W, L12
        let dx = final_w - final_l12;
        let h_sq = l23 * l23 - dx * dx;
        if h_sq >= 0.0 {
            h_sq.sqrt()
        } else {
            // Fallback: treat as rectangular (H = L23)
            l23
        }
    } else {
        return Err("参数不足，无法确定高度 H".to_string());
    };

    // Step 4: Validate
    let l23_val = l23_solved.ok_or("无法求解三角形 2-3-4 的边长")?;
    let l34_val = l34_new.ok_or("无法求解边 3→4")?;
    let l24_val = l24_new.ok_or("无法求解边 2→4")?;
    let a3_val = a3_new.ok_or("无法求解 ∠3")?;
    let a4_val = a4_new.ok_or("无法求解 ∠4")?;
    let a2_val = a2_new.ok_or("无法求解 ∠2")?;

    if final_w <= 0.0 || final_l12 <= 0.0 || final_h <= 0.0 {
        return Err("宽度和高度必须为正数".to_string());
    }

    // Step 5: Compute point 4 coordinates using general rotation
    // Direction of 3→2: (L12 - W, -H)
    let dx32 = final_l12 - final_w;
    let dy32 = -final_h;
    let ux = dx32 / l23_val;
    let uy = dy32 / l23_val;

    // Rotate 3→2 direction clockwise by a3 to get 3→4 direction
    let a3_rad = a3_val.to_radians();
    let dx34 = ux * a3_rad.cos() + uy * a3_rad.sin();
    let dy34 = -ux * a3_rad.sin() + uy * a3_rad.cos();

    // Point 4 = vertex 3 + L34 * direction 3→4
    let x4 = final_w + l34_val * dx34;
    let y4 = final_h + l34_val * dy34;

    Ok(HoofResult {
        w: round_nav(final_w),
        l12: round_nav(final_l12),
        h: round_nav(final_h),
        l23: round_nav(l23_val),
        l34: round_nav(l34_val),
        l24: round_nav(l24_val),
        a3: round_nav(a3_val),
        a4: round_nav(a4_val),
        a2: round_nav(a2_val),
        x4: round_nav(x4),
        y4: round_nav(y4),
    })
}

// ═══════════════════════════════════════════════════════════════════
// Triangle Nav Solver (ported from 1.py)
// ═══════════════════════════════════════════════════════════════════

const NAV_EPS: f64 = 1e-8;

fn sin_deg(x: f64) -> f64 {
    x.to_radians().sin()
}

fn cos_deg(x: f64) -> f64 {
    x.to_radians().cos()
}

fn acos_deg(x: f64) -> f64 {
    x.clamp(-1.0, 1.0).acos().to_degrees()
}

fn asin_deg(x: f64) -> f64 {
    x.clamp(-1.0, 1.0).asin().to_degrees()
}

fn valid_nav_angle(x: f64) -> bool {
    x > NAV_EPS && x < 180.0 - NAV_EPS
}

#[allow(dead_code)]
fn valid_nav_side(x: f64) -> bool {
    x > NAV_EPS
}

#[derive(Debug, Clone)]
struct NavTriangleSolution {
    l12: f64,
    l23: f64,
    l13: f64,
    angle1: f64,
    angle2: f64,
    angle3: f64,
}

fn sss_to_angles(a: f64, b: f64, c: f64) -> Result<(f64, f64, f64), String> {
    if a + b <= c + NAV_EPS || a + c <= b + NAV_EPS || b + c <= a + NAV_EPS {
        return Err("三条边无法组成三角形".to_string());
    }
    // Guard: prevent division by zero if any side is zero or near-zero
    let denom_a = 2.0 * b * c;
    let denom_b = 2.0 * a * c;
    if denom_a.abs() < NAV_EPS || denom_b.abs() < NAV_EPS {
        return Err("边长过小，无法计算角度".to_string());
    }
    let a_val = round_nav(acos_deg((b * b + c * c - a * a) / denom_a));
    let b_val = round_nav(acos_deg((a * a + c * c - b * b) / denom_b));
    let c_val = round_nav(180.0 - a_val - b_val);
    // Guard: check computed angles are finite
    if !a_val.is_finite() || !b_val.is_finite() || !c_val.is_finite() {
        return Err("计算角度异常（包含 NaN 或无穷大）".to_string());
    }
    Ok((a_val, b_val, c_val))
}

fn make_solution(a: f64, b: f64, c: f64) -> Result<NavTriangleSolution, String> {
    let (a_val, b_val, c_val) = sss_to_angles(a, b, c)?;
    Ok(NavTriangleSolution {
        l12: round_nav(c),
        l23: round_nav(a),
        l13: round_nav(b),
        angle1: a_val,
        angle2: b_val,
        angle3: c_val,
    })
}

fn nav_solve_triangle(
    l12: Option<f64>,
    l23: Option<f64>,
    l13: Option<f64>,
    angle1: Option<f64>,
    angle2: Option<f64>,
    angle3: Option<f64>,
) -> Result<Vec<NavTriangleSolution>, String> {
    // In the Python code: a=l23, b=l13, c=l12; A=angle1, B=angle2, C=angle3
    let a = l23;
    let b = l13;
    let c = l12;
    let av = angle1;
    let bv = angle2;
    let cv = angle3;

    // Collect known sides and angles
    let mut known_sides: HashMap<&str, f64> = HashMap::new();
    if let Some(v) = a { known_sides.insert("a", v); }
    if let Some(v) = b { known_sides.insert("b", v); }
    if let Some(v) = c { known_sides.insert("c", v); }

    let mut known_angles: HashMap<&str, f64> = HashMap::new();
    if let Some(v) = av { known_angles.insert("A", v); }
    if let Some(v) = bv { known_angles.insert("B", v); }
    if let Some(v) = cv { known_angles.insert("C", v); }

    // Validate
    for (name, value) in &known_sides {
        if !valid_nav_side(*value) {
            return Err(format!("边 {} 必须大于 0", name));
        }
    }
    for (name, value) in &known_angles {
        if !valid_nav_angle(*value) {
            return Err(format!("角 {} 必须在 0° 到 180° 之间", name));
        }
    }

    if known_sides.is_empty() {
        return Err("至少输入一条边".to_string());
    }
    if known_angles.values().sum::<f64>() >= 180.0 + NAV_EPS {
        return Err("角度之和不能大于或等于 180°".to_string());
    }

    // AAS/ASA case: 2+ angles and 1+ sides
    // IMPORTANT: Check AAS/ASA BEFORE SSS so that when both conditions
    // are met (e.g., all 3 sides + all 3 angles known after first solve),
    // the user-provided angles are preserved instead of recomputed from
    // sides via law of cosines (which introduces floating-point drift).
    if known_angles.len() >= 2 && known_sides.len() >= 1 {
        let mut a2 = av;
        let mut b2 = bv;
        let mut c2 = cv;
        if a2.is_none() {
            a2 = Some(180.0 - b2.unwrap() - c2.unwrap());
        } else if b2.is_none() {
            b2 = Some(180.0 - a2.unwrap() - c2.unwrap());
        } else if c2.is_none() {
            c2 = Some(180.0 - a2.unwrap() - b2.unwrap());
        }
        let a2v = a2.ok_or("角度计算失败")?;
        let b2v = b2.ok_or("角度计算失败")?;
        let c2v = c2.ok_or("角度计算失败")?;

        if !valid_nav_angle(a2v) || !valid_nav_angle(b2v) || !valid_nav_angle(c2v) {
            return Err("角度组合不合法".to_string());
        }

        let sin_for_scale = if a.is_some() {
            sin_deg(a2v)
        } else if b.is_some() {
            sin_deg(b2v)
        } else {
            sin_deg(c2v)
        };
        // Guard: prevent division by near-zero sin value
        if sin_for_scale.abs() < NAV_EPS {
            return Err("角度组合导致正弦值过小，无法求解".to_string());
        }
        let scale = if a.is_some() {
            a.unwrap() / sin_for_scale
        } else if b.is_some() {
            b.unwrap() / sin_for_scale
        } else {
            c.unwrap() / sin_for_scale
        };

        // Guard: check scale and computed sides are finite
        let l12_val = scale * sin_deg(c2v);
        let l23_val = scale * sin_deg(a2v);
        let l13_val = scale * sin_deg(b2v);
        if !scale.is_finite() || !l12_val.is_finite() || !l23_val.is_finite() || !l13_val.is_finite() {
            return Err("计算结果异常（包含 NaN 或无穷大）".to_string());
        }

        return Ok(vec![NavTriangleSolution {
            l12: round_nav(l12_val),
            l23: round_nav(l23_val),
            l13: round_nav(l13_val),
            angle1: round_nav(a2v),
            angle2: round_nav(b2v),
            angle3: round_nav(c2v),
        }]);
    }

    // SSS case (only reached when we have 3 sides but fewer than 2 angles)
    if known_sides.len() == 3 {
        let a_v = a.unwrap();
        let b_v = b.unwrap();
        let c_v = c.unwrap();
        return Ok(vec![make_solution(a_v, b_v, c_v)?]);
    }

    // SAS or SSA: 2 sides and 1 angle
    if known_sides.len() == 2 && known_angles.len() == 1 {
        let angle_name = known_angles.keys().next().unwrap();

        // SAS cases (angle is included between the two known sides)
        if *angle_name == "A" && known_sides.contains_key("b") && known_sides.contains_key("c") {
            let a2v = (b.unwrap() * b.unwrap() + c.unwrap() * c.unwrap()
                - 2.0 * b.unwrap() * c.unwrap() * cos_deg(av.unwrap()))
            .abs()
            .sqrt();
            return Ok(vec![make_solution(a2v, b.unwrap(), c.unwrap())?]);
        }
        if *angle_name == "B" && known_sides.contains_key("a") && known_sides.contains_key("c") {
            let b2v = (a.unwrap() * a.unwrap() + c.unwrap() * c.unwrap()
                - 2.0 * a.unwrap() * c.unwrap() * cos_deg(bv.unwrap()))
            .abs()
            .sqrt();
            return Ok(vec![make_solution(a.unwrap(), b2v, c.unwrap())?]);
        }
        if *angle_name == "C" && known_sides.contains_key("a") && known_sides.contains_key("b") {
            let c2v = (a.unwrap() * a.unwrap() + b.unwrap() * b.unwrap()
                - 2.0 * a.unwrap() * b.unwrap() * cos_deg(cv.unwrap()))
            .abs()
            .sqrt();
            return Ok(vec![make_solution(a.unwrap(), b.unwrap(), c2v)?]);
        }

        // SSA case
        return nav_solve_ssa(a, b, c, av, bv, cv);
    }

    Err("已知条件不足".to_string())
}

fn nav_solve_ssa(
    a: Option<f64>,
    b: Option<f64>,
    c: Option<f64>,
    av: Option<f64>,
    bv: Option<f64>,
    cv: Option<f64>,
) -> Result<Vec<NavTriangleSolution>, String> {
    let angle_values: HashMap<&str, Option<f64>> = [("A", av), ("B", bv), ("C", cv)]
        .into_iter().collect();
    let side_values: HashMap<&str, Option<f64>> = [("a", a), ("b", b), ("c", c)]
        .into_iter().collect();

    let known_angle_name = angle_values
        .iter()
        .find(|(_, v)| v.is_some())
        .map(|(k, _)| *k)
        .ok_or("未找到已知角")?;
    let known_angle = angle_values[known_angle_name].unwrap();
    let opposite_side_name = known_angle_name.to_lowercase();
    let opposite_side = side_values
        .get(opposite_side_name.as_str())
        .and_then(|v| *v)
        .ok_or_else(|| format!("两边一角时，需要输入该角的对边，或改为输入夹角"))?;

    let other_side_entry = side_values
        .iter()
        .find(|(k, v)| **k != opposite_side_name.as_str() && v.is_some())
        .ok_or("输入条件不合法")?;
    let other_side_name = *other_side_entry.0;
    let other_side = other_side_entry.1.unwrap();

    // Guard: prevent division by zero if opposite_side is zero or near-zero
    if opposite_side.abs() < NAV_EPS {
        return Err("对边长度不能为零".to_string());
    }

    // Guard: prevent division by near-zero sin(known_angle)
    // This handles the edge case where the known angle is close to 0° or 180°,
    // which would make sin(known_angle) ≈ 0 and cause Inf in scale computation.
    let sin_known = sin_deg(known_angle);
    if sin_known.abs() < NAV_EPS {
        return Err("已知角的正弦值过小，无法求解".to_string());
    }

    let sin_other = other_side * sin_known / opposite_side;
    if sin_other > 1.0 + NAV_EPS {
        return Err("无解".to_string());
    }
    // Guard: check sin_other is finite before proceeding
    if !sin_other.is_finite() {
        return Err("计算中间值异常（sin_other 为无穷或 NaN）".to_string());
    }
    let sin_other_clamped = sin_other.clamp(-1.0, 1.0);
    let first_other_angle = asin_deg(sin_other_clamped);
    let mut possible_other_angles = vec![first_other_angle];
    let second_other_angle = 180.0 - first_other_angle;
    if (second_other_angle - first_other_angle).abs() > 1e-6 {
        possible_other_angles.push(second_other_angle);
    }

    let mut solutions = Vec::new();

    for other_angle in possible_other_angles {
        let third_angle = 180.0 - known_angle - other_angle;
        if !valid_nav_angle(third_angle) {
            continue;
        }

        // Build the full angle map
        let mut angles_map: HashMap<&str, f64> = HashMap::new();
        if let Some(v) = av { angles_map.insert("A", v); }
        if let Some(v) = bv { angles_map.insert("B", v); }
        if let Some(v) = cv { angles_map.insert("C", v); }
        angles_map.insert(known_angle_name, known_angle);
        angles_map.insert(other_side_name, other_angle);

        // Find the third angle name (defensive: use ok_or instead of unwrap)
        let third_angle_name = ["A", "B", "C"]
            .iter()
            .find(|&&name| !angles_map.contains_key(name))
            .ok_or("内部错误：无法确定第三个角")?;
        angles_map.insert(third_angle_name, third_angle);

        let scale = opposite_side / sin_known;
        // Guard: check scale is finite
        if !scale.is_finite() {
            continue; // skip this solution branch
        }
        let a_val = scale * sin_deg(angles_map["A"]);
        let b_val = scale * sin_deg(angles_map["B"]);
        let c_val = scale * sin_deg(angles_map["C"]);

        // Guard: check all computed values are finite before adding
        if !a_val.is_finite() || !b_val.is_finite() || !c_val.is_finite() {
            continue; // skip this solution branch
        }

        solutions.push(NavTriangleSolution {
            l12: round_nav(c_val),
            l23: round_nav(a_val),
            l13: round_nav(b_val),
            angle1: round_nav(angles_map["A"]),
            angle2: round_nav(angles_map["B"]),
            angle3: round_nav(angles_map["C"]),
        });
    }

    if solutions.is_empty() {
        return Err("无解".to_string());
    }
    Ok(solutions)
}

fn bearing_to_vector(bearing_deg: f64, distance: f64) -> (f64, f64) {
    let rad = bearing_deg.to_radians();
    let dx = rad.sin() * distance;
    let dy = rad.cos() * distance;
    (dx, dy)
}

fn side_length(sol: &NavTriangleSolution, side: &str) -> Result<f64, String> {
    let mut chars: Vec<char> = side.chars().collect();
    chars.sort();
    let sorted: String = chars.into_iter().collect();
    match sorted.as_str() {
        "12" => Ok(sol.l12),
        "23" => Ok(sol.l23),
        "13" => Ok(sol.l13),
        _ => Err("边只能输入 12、21、23、32、13、31".to_string()),
    }
}

fn orient_triangle(
    sol: &NavTriangleSolution,
    directed_side: &str,
    bearing: f64,
    mirror: &str,
) -> Result<HashMap<String, (f64, f64)>, String> {
    let ds = directed_side.trim();
    if !["12", "21", "23", "32", "13", "31"].contains(&ds) {
        return Err("指定边只能输入 12、21、23、32、13、31".to_string());
    }

    let start_char = ds.chars().next().ok_or("指定边格式错误")?;
    let end_char = ds.chars().nth(1).ok_or("指定边格式错误")?;

    let third_char = ['1', '2', '3']
        .iter()
        .find(|&&c| c != start_char && c != end_char)
        .ok_or("内部错误：无法确定第三个顶点")?;

    let d = side_length(sol, ds)?;
    // Guard: prevent division by zero if the directed side has zero length
    if d.abs() < NAV_EPS {
        return Err("指定边长度为零，无法定位三角形".to_string());
    }
    let (dx, dy) = bearing_to_vector(bearing, d);
    let start = (0.0, 0.0);
    let end = (dx, dy);

    let r_start = side_length(sol, &format!("{}{}", start_char, third_char))?;
    let r_end = side_length(sol, &format!("{}{}", end_char, third_char))?;
    let a_val = (r_start * r_start - r_end * r_end + d * d) / (2.0 * d);
    let h2 = r_start * r_start - a_val * a_val;
    if h2 < -1e-6 {
        return Err("无法生成图形".to_string());
    }
    let h = h2.max(0.0).sqrt();
    let ux = dx / d;
    let uy = dy / d;
    let left_x = -uy;
    let left_y = ux;
    let sign = if mirror == "left" { 1.0 } else { -1.0 };
    let third = (
        start.0 + a_val * ux + sign * h * left_x,
        start.1 + a_val * uy + sign * h * left_y,
    );

    // Guard: validate all coordinates are finite (not NaN or Inf)
    if !start.0.is_finite() || !start.1.is_finite()
        || !end.0.is_finite() || !end.1.is_finite()
        || !third.0.is_finite() || !third.1.is_finite()
    {
        return Err("计算坐标异常（包含 NaN 或无穷大）".to_string());
    }

    let mut coords = HashMap::new();
    coords.insert(start_char.to_string(), start);
    coords.insert(end_char.to_string(), end);
    coords.insert(third_char.to_string(), third);
    Ok(coords)
}

#[derive(Debug, Deserialize)]
pub struct TriangleNavInput {
    l12: Option<f64>,
    l23: Option<f64>,
    l13: Option<f64>,
    angle1: Option<f64>,
    angle2: Option<f64>,
    angle3: Option<f64>,
    directed_side: String,
    bearing: f64,
    mirror: String,
}

#[derive(Debug, Serialize, Clone)]
pub struct Point2D {
    x: f64,
    y: f64,
}

#[derive(Debug, Serialize, Clone)]
pub struct TriangleNavSolutionResult {
    l12: f64,
    l23: f64,
    l13: f64,
    angle1: f64,
    angle2: f64,
    angle3: f64,
    p1: Point2D,
    p2: Point2D,
    p3: Point2D,
}

#[derive(Debug, Serialize, Clone)]
pub struct TriangleNavResult {
    solutions: Vec<TriangleNavSolutionResult>,
}

/// Check that a NavTriangleSolution contains only finite values (no NaN or Inf).
fn is_solution_finite(sol: &NavTriangleSolution) -> bool {
    sol.l12.is_finite() && sol.l23.is_finite() && sol.l13.is_finite()
        && sol.angle1.is_finite() && sol.angle2.is_finite() && sol.angle3.is_finite()
}

#[tauri::command]
fn solve_triangle_nav(input: TriangleNavInput) -> Result<TriangleNavResult, String> {
    let solutions = nav_solve_triangle(
        input.l12, input.l23, input.l13,
        input.angle1, input.angle2, input.angle3,
    )?;

    let mut results = Vec::new();
    for sol in &solutions {
        // Guard: validate solution values are finite before proceeding
        if !is_solution_finite(sol) {
            return Err("计算结果异常（包含 NaN 或无穷大），请检查输入值".to_string());
        }

        let coords = orient_triangle(sol, &input.directed_side, input.bearing, &input.mirror)?;
        let p1 = coords.get("1").ok_or("缺少顶点1坐标")?;
        let p2 = coords.get("2").ok_or("缺少顶点2坐标")?;
        let p3 = coords.get("3").ok_or("缺少顶点3坐标")?;

        // Guard: final validation that all output values are finite
        // This prevents NaN/Inf from crashing Tauri's JSON serialization
        let result = TriangleNavSolutionResult {
            l12: sol.l12,
            l23: sol.l23,
            l13: sol.l13,
            angle1: sol.angle1,
            angle2: sol.angle2,
            angle3: sol.angle3,
            p1: Point2D { x: p1.0, y: p1.1 },
            p2: Point2D { x: p2.0, y: p2.1 },
            p3: Point2D { x: p3.0, y: p3.1 },
        };
        if !result.l12.is_finite() || !result.l23.is_finite() || !result.l13.is_finite()
            || !result.angle1.is_finite() || !result.angle2.is_finite() || !result.angle3.is_finite()
            || !result.p1.x.is_finite() || !result.p1.y.is_finite()
            || !result.p2.x.is_finite() || !result.p2.y.is_finite()
            || !result.p3.x.is_finite() || !result.p3.y.is_finite()
        {
            return Err("计算结果异常（包含 NaN 或无穷大），请检查输入值".to_string());
        }

        results.push(result);
    }

    Ok(TriangleNavResult { solutions: results })
}

// ═══════════════════════════════════════════════════════════════════
// Butterfly (蝴蝶型) Solver
// ═══════════════════════════════════════════════════════════════════
//
// Geometric definition:
//   Vertices: 1 (bottom-left), 2 (top-right), 3 (bottom-right), 4 (top-left)
//   Real edges: edge41 (1→4 vertical), edge23 (2→3 vertical),
//               edge43 (4→3 diagonal), edge12 (1→2 diagonal)
//   Dashed: edge13_full (1→3 total width, horizontal reference)
//   Angles: angle_i = angle at vertex i between vertical edge and diagonal
//   Intersection: C = intersection of diagonals 4-3 and 1-2
//
// DOF:
//   General quadrilateral: 5 DOF → needs ≥5 independent inputs
//   Axis-aligned (edge41 ∥ edge23): 4 DOF → needs ≥4 independent inputs
//   Axis-aligned + both vertical ⊥ base: 3 DOF → needs ≥3 independent inputs

use levenberg_marquardt::{LeastSquaresProblem, LevenbergMarquardt};
use nalgebra::{Const, DefaultAllocator, Dyn, OMatrix, OVector, Owned, Vector, U5};

/// Angle between two 2D vectors (in degrees)
fn angle_between(v1x: f64, v1y: f64, v2x: f64, v2y: f64) -> f64 {
    let n1 = v1x.hypot(v1y);
    let n2 = v2x.hypot(v2y);
    if n1 < 1e-12 || n2 < 1e-12 {
        return 0.0;
    }
    let cos_a = ((v1x * v2x + v1y * v2y) / (n1 * n2)).clamp(-1.0, 1.0);
    cos_a.acos().to_degrees()
}

/// Compute intersection C of lines 1-2 and 4-3
/// Returns (cx, cy) or None if degenerate
fn intersection_c(W: f64, x4: f64, y4: f64, x2: f64, y2: f64) -> Option<(f64, f64)> {
    if y4.abs() < 1e-9 {
        return None;
    }
    let denom = x2 + y2 * (W - x4) / y4;
    if denom.abs() < 1e-9 {
        return None;
    }
    let t = W / denom;
    Some((t * x2, t * y2))
}

#[derive(Debug, Deserialize)]
pub struct ButterflyInput {
    edge41: Option<f64>,
    edge23: Option<f64>,
    edge43: Option<f64>,
    edge12: Option<f64>,
    edge13_full: Option<f64>,
    angle1: Option<f64>,
    angle2: Option<f64>,
    angle3: Option<f64>,
    angle4: Option<f64>,
    angle_c: Option<f64>,
    seg4c: Option<f64>,
    seg2c: Option<f64>,
    seg1c: Option<f64>,
    seg3c: Option<f64>,
    axis_aligned: bool,
}

#[derive(Debug, Serialize, Clone)]
pub struct ButterflyResult {
    edge41: f64,
    edge23: f64,
    edge43: f64,
    edge12: f64,
    edge13_full: f64,
    angle1: f64,
    angle2: f64,
    angle3: f64,
    angle4: f64,
    angle_c: f64,
    seg4c: f64,
    seg2c: f64,
    seg1c: f64,
    seg3c: f64,
    // Vertex coordinates (math coords, y-up, vertex 1 at origin)
    x4: f64,
    y4: f64,
    x2: f64,
    y2: f64,
    w: f64,
}

/// Residuals computation for the butterfly solver
/// Given parameters (W, x4, y4, x2, y2) and known constraints, compute residual vector.
fn bf_compute_residuals(
    params: [f64; 5],
    knowns: &[(&str, f64)],
    axis_aligned: bool,
) -> Vec<f64> {
    let [w, x4, y4, x2, y2] = params;
    let mut res = Vec::with_capacity(knowns.len() + if axis_aligned { 2 } else { 0 });

    let c_opt = intersection_c(w, x4, y4, x2, y2);

    for &(field, val) in knowns {
        let r = match field {
            "edge41" => x4.hypot(y4) - val,
            "edge23" => (x2 - w).hypot(y2) - val,
            "edge43" => (x4 - w).hypot(y4) - val,
            "edge12" => x2.hypot(y2) - val,
            "edge13_full" => w - val,
            "angleC" => {
                if let Some((cx, cy)) = c_opt {
                    angle_between(-cx, -cy, x4 - cx, y4 - cy) - val
                } else {
                    1e6
                }
            }
            "seg4C" => {
                if let Some((cx, cy)) = c_opt {
                    (x4 - cx).hypot(y4 - cy) - val
                } else {
                    1e6
                }
            }
            "seg2C" => {
                if let Some((cx, cy)) = c_opt {
                    (x2 - cx).hypot(y2 - cy) - val
                } else {
                    1e6
                }
            }
            "seg1C" => {
                if let Some((cx, cy)) = c_opt {
                    cx.hypot(cy) - val
                } else {
                    1e6
                }
            }
            "seg3C" => {
                if let Some((cx, cy)) = c_opt {
                    (w - cx).hypot(cy) - val
                } else {
                    1e6
                }
            }
            _ if field.starts_with("angle") => {
                let vtx: i32 = field.chars().last().unwrap().to_digit(10).unwrap() as i32;
                let (v1x, v1y, v2x, v2y) = match vtx {
                    1 => (x4, y4, x2, y2),
                    2 => (w - x2, -y2, -x2, -y2),
                    3 => (x2 - w, y2, x4 - w, y4),
                    4 => (-x4, -y4, w - x4, -y4),
                    _ => (0.0, 0.0, 0.0, 0.0),
                };
                angle_between(v1x, v1y, v2x, v2y) - val
            }
            _ => 0.0,
        };
        res.push(r);
    }

    if axis_aligned {
        res.push(x4);       // x4 = 0
        res.push(x2 - w);   // x2 = W
    }

    res
}

/// LM Problem adapter for the butterfly solver (levenberg-marquardt trait)
struct ButterflyProblem<'a> {
    knowns: &'a [(&'a str, f64)],
    axis_aligned: bool,
    params: [f64; 5],
}

impl<'a> ButterflyProblem<'a> {
    fn n_residuals(&self) -> usize {
        self.knowns.len() + if self.axis_aligned { 2 } else { 0 }
    }
}

impl<'a> LeastSquaresProblem<f64, Dyn, U5> for ButterflyProblem<'a>
where
    DefaultAllocator: nalgebra::allocator::Allocator<f64, Dyn>
        + nalgebra::allocator::Allocator<f64, Dyn, U5>
        + nalgebra::allocator::Allocator<f64, U5>,
{
    type ResidualStorage = Owned<f64, Dyn>;
    type JacobianStorage = Owned<f64, Dyn, U5>;
    type ParameterStorage = Owned<f64, U5>;

    fn set_params(&mut self, p: &Vector<f64, U5, Self::ParameterStorage>) {
        for i in 0..5 {
            self.params[i] = p[i];
        }
    }

    fn params(&self) -> Vector<f64, U5, Self::ParameterStorage> {
        Vector::<f64, U5, Self::ParameterStorage>::from_column_slice(&self.params)
    }

    fn residuals(&self) -> Option<OVector<f64, Dyn>> {
        let r = bf_compute_residuals(self.params, self.knowns, self.axis_aligned);
        Some(OVector::<f64, Dyn>::from_vec(r))
    }

    fn jacobian(&self) -> Option<OMatrix<f64, Dyn, U5>> {
        // Central-difference numerical Jacobian
        let n = self.n_residuals();
        let mut j = OMatrix::<f64, Dyn, U5>::zeros_generic(Dyn(n), Const::<5>);
        for i in 0..5 {
            let h = 1e-7 * self.params[i].abs().max(1.0);
            let mut p_plus = self.params;
            p_plus[i] += h;
            let mut p_minus = self.params;
            p_minus[i] -= h;
            let rp = bf_compute_residuals(p_plus, self.knowns, self.axis_aligned);
            let rm = bf_compute_residuals(p_minus, self.knowns, self.axis_aligned);
            for k in 0..n {
                j[(k, i)] = (rp[k] - rm[k]) / (2.0 * h);
            }
        }
        Some(j)
    }
}

pub fn solve_butterfly_inner(input: &ButterflyInput) -> Result<ButterflyResult, String> {
    // Collect known fields
    let mut knowns: Vec<(&str, f64)> = Vec::new();
    if let Some(v) = input.edge41 { knowns.push(("edge41", v)); }
    if let Some(v) = input.edge23 { knowns.push(("edge23", v)); }
    if let Some(v) = input.edge43 { knowns.push(("edge43", v)); }
    if let Some(v) = input.edge12 { knowns.push(("edge12", v)); }
    if let Some(v) = input.edge13_full { knowns.push(("edge13_full", v)); }
    if let Some(v) = input.angle1 { knowns.push(("angle1", v)); }
    if let Some(v) = input.angle2 { knowns.push(("angle2", v)); }
    if let Some(v) = input.angle3 { knowns.push(("angle3", v)); }
    if let Some(v) = input.angle4 { knowns.push(("angle4", v)); }
    if let Some(v) = input.angle_c { knowns.push(("angleC", v)); }
    if let Some(v) = input.seg4c { knowns.push(("seg4C", v)); }
    if let Some(v) = input.seg2c { knowns.push(("seg2C", v)); }
    if let Some(v) = input.seg1c { knowns.push(("seg1C", v)); }
    if let Some(v) = input.seg3c { knowns.push(("seg3C", v)); }

    let needed = if input.axis_aligned { 3 } else { 5 };
    if knowns.len() < needed {
        return Err(format!(
            "{}模式需要至少 {} 项,当前 {} 项",
            if input.axis_aligned { "轴对齐" } else { "一般" },
            needed,
            knowns.len()
        ));
    }

    // Validate inputs
    for (name, val) in &knowns {
        if *val <= 0.0 {
            return Err(format!("{} 必须大于 0", name));
        }
        if name.starts_with("angle") && *val >= 180.0 {
            return Err(format!("{} 必须小于 180°", name));
        }
    }

    // Generate initial guesses from known values
    let e41_g = input.edge41.unwrap_or(80.0);
    let e23_g = input.edge23.unwrap_or(e41_g);
    let w_g = input.edge13_full.unwrap_or(60.0_f64.max(e41_g));

    let initial_guesses: [[f64; 5]; 3] = [
        [w_g, 0.0, e41_g, w_g, e23_g],
        [w_g * 1.4, e41_g * 0.4, e41_g * 0.85, w_g * 0.7, e23_g * 1.2],
        [w_g * 0.6, -e41_g * 0.3, e41_g * 1.1, w_g * 1.3, e23_g * 0.7],
    ];

    let axis_aligned = input.axis_aligned;

    // Run LM from each initial guess
    let mut valid_solutions: Vec<[f64; 5]> = Vec::new();

    for x0 in &initial_guesses {
        let problem = ButterflyProblem {
            knowns: &knowns,
            axis_aligned,
            params: *x0,
        };

        let lm = LevenbergMarquardt::new()
            .with_xtol(1e-12)
            .with_ftol(1e-12)
            .with_patience(100);
        let (final_problem, _report) = lm.minimize(problem);

        // Check residuals
        let res = bf_compute_residuals(final_problem.params, &knowns, axis_aligned);
        let max_res = res.iter().map(|r| r.abs()).fold(0.0_f64, f64::max);
        if max_res > 1e-3 {
            continue;
        }

        let [w, x4, y4, x2, y2] = final_problem.params;
        if y4 <= 1e-6 || y2 <= 1e-6 || w <= 1e-6 {
            continue;
        }
        valid_solutions.push([w, x4, y4, x2, y2]);
    }

    if valid_solutions.is_empty() {
        return Err("无解或输入相互矛盾,请检查数值".to_string());
    }

    // Check for multiple distinct solutions (indicates underdetermined system)
    let sol0 = valid_solutions[0];
    let scale: [f64; 5] = std::array::from_fn(|i| sol0[i].abs().max(1.0));
    for sol in &valid_solutions[1..] {
        let max_rel_diff = (0..5)
            .map(|i| (sol[i] - sol0[i]).abs() / scale[i])
            .fold(0.0_f64, f64::max);
        if max_rel_diff > 1e-3 {
            return Err(
                "输入约束之间存在依赖关系,系统欠定(同一组输入对应多个解)。请再给 1 个独立量。".to_string()
            );
        }
    }

    let (w, x4, y4, x2, y2) = (sol0[0], sol0[1], sol0[2], sol0[3], sol0[4]);

    // Compute all derived quantities
    let edge41 = x4.hypot(y4);
    let edge23 = (x2 - w).hypot(y2);
    let edge43 = (x4 - w).hypot(y4);
    let edge12 = x2.hypot(y2);
    let edge13_full = w;

    let angle1 = angle_between(x4, y4, x2, y2);
    let angle2 = angle_between(w - x2, -y2, -x2, -y2);
    let angle3 = angle_between(x2 - w, y2, x4 - w, y4);
    let angle4 = angle_between(-x4, -y4, w - x4, -y4);

    let c = intersection_c(w, x4, y4, x2, y2);
    let (angle_c, seg4c, seg2c, seg1c, seg3c) = if let Some((cx, cy)) = c {
        let ac = angle_between(-cx, -cy, x4 - cx, y4 - cy);
        let s4c = (x4 - cx).hypot(y4 - cy);
        let s2c = (x2 - cx).hypot(y2 - cy);
        let s1c = cx.hypot(cy);
        let s3c = (w - cx).hypot(cy);
        (ac, s4c, s2c, s1c, s3c)
    } else {
        (0.0, 0.0, 0.0, 0.0, 0.0)
    };

    Ok(ButterflyResult {
        edge41: round_nav(edge41),
        edge23: round_nav(edge23),
        edge43: round_nav(edge43),
        edge12: round_nav(edge12),
        edge13_full: round_nav(edge13_full),
        angle1: round_nav(angle1),
        angle2: round_nav(angle2),
        angle3: round_nav(angle3),
        angle4: round_nav(angle4),
        angle_c: round_nav(angle_c),
        seg4c: round_nav(seg4c),
        seg2c: round_nav(seg2c),
        seg1c: round_nav(seg1c),
        seg3c: round_nav(seg3c),
        x4: round_nav(x4),
        y4: round_nav(y4),
        x2: round_nav(x2),
        y2: round_nav(y2),
        w: round_nav(w),
    })
}

#[tauri::command]
fn solve_butterfly(input: ButterflyInput) -> Result<ButterflyResult, String> {
    solve_butterfly_inner(&input)
}

// ═══════════════════════════════════════════════════════════════════
// Tauri Commands
// ═══════════════════════════════════════════════════════════════════

#[tauri::command]
fn solve_trapezoid(input: TrapezoidInput) -> Result<TrapezoidResult, String> {
    solve_trapezoid_inner(&input)
}

#[tauri::command]
fn solve_hoof(input: HoofInput) -> Result<HoofResult, String> {
    solve_hoof_inner(&input)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let shift_c = Shortcut::new(Some(Modifiers::SHIFT), Code::KeyC);
    let end_key = Shortcut::new(None, Code::End);
    let home_key = Shortcut::new(None, Code::Home);

    tauri::Builder::default()
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(move |app, shortcut, event| {
                    if event.state != ShortcutState::Pressed {
                        return;
                    }
                    if shortcut == &shift_c {
                        if let Some(window) = app.get_webview_window("main") {
                            if window.is_visible().unwrap_or(false) {
                                let _ = window.hide();
                            } else {
                                let _ = window.show();
                                let _ = window.set_focus();
                            }
                        }
                    }
                    if shortcut == &end_key {
                        let _ = app.emit("cycle-page", ());
                    }
                    if shortcut == &home_key {
                        let _ = app.emit("toggle-disguise", ());
                        // Ensure webview has focus after toggling disguise mode
                        // so keyboard input is captured by the JS layer
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.set_focus();
                        }
                    }
                })
                .build(),
        )
        .setup(move |app| {
            app.global_shortcut().register(shift_c)?;
            app.global_shortcut().register(end_key)?;
            app.global_shortcut().register(home_key)?;

            // Ensure the WebView has focus on startup (Windows WebView2 fix)
            // Without this, the WebView might not receive keyboard events initially
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.set_focus();
            }

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![solve_trapezoid, solve_hoof, solve_triangle_nav, solve_butterfly])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
