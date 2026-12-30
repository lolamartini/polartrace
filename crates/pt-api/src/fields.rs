//! Names a request may use. A field no command knows is almost always a misspelling (`semi_diamter`, `wavelenghts`),
//! and the engine would otherwise go on with the default: every answer to such a request carries a warning.
//! Fields that start with `_` are private to the caller and never reported. The JavaScript engine keeps the same lists
//! (`FIELD_NAMES`); add a new field to both.
use super::*;

const REQUEST: &str = "a abs_p abs_s absorbed_by accommodation_d active adjust after aim_gpu algorithm allocation ambient_nm analyzer \
    analyzer_deg angles_deg aoi_deg aoi_step_deg array asphere author axes_deg axial_color axis_deg axis_tol_deg \
    azimuth_deg azimuth_step_deg b backend band band_points basis batch beam beam_radius bodies branches budget \
    cases catalog cell center cgh cgh_position chamfers check chord_tolerance chunk_rays circular_sign cmd coating \
    coating_file coatings coherent color colour columns comments compensator compensator_iter compensator_rays \
    compensators configs conic contrast contrast_um cost criterion crop crossover crown crystal cte cutoff_x \
    d_orient_deg data date decenter decompose defocus defocus_scan delta delta_minus delta_plus departure \
    depolarization_index depolarization_power depth_um design_rms_spot_um detected detector detector_thickness \
    detectors diattenuation distribution dn dndt dnu_x drawing dropped edge edge_margin ee_radius_mm encircled efl efl_ok \
    efl_tolerance efl_weight electrons_expected element elements ellipticity_deg environment error escape escaped \
    extent extent_um eye fallback_radius far_field fast_orient_deg fiber field field_deg field_grid field_index field_weights \
    fill findings first flint fno focus focus_change focus_z format frame frame_rotation_deg free from from_c \
    gdd_fs2 generate generations generic glass glasses global gpu_aim gradient grating grid groove half half_width hits \
    housing id ignore_apertures illuminant illumination image incident include_points inner_radius_mm input \
    intensities intensity invert jacobian jones kind label lambda laser last lateral_color layer layers lidt limit \
    linear_axis_deg linear_retardance_deg m m00 m00_total m_d m_delta m_r mapping margin material material_names \
    max max_angle_deg max_aoi_deg max_candidates max_deg max_diameter_ratio max_error_nm max_field max_hits \
    max_iter max_nodes max_rows max_scatter max_solutions memory_limit_mb merit metric min min_angle_deg min_deg \
    mirror mirror_material mirror_thickness mode model monochromatic monte_carlo mount_cte mount_stress mpsf mtf \
    mtf_nu mueller mutation n n_in n_out name near nodes noise nominal nominal_metrics nonsequential norm_radius \
    note notes now nu nu_max nu_steps nx ny object object_z objective offset op operands optimize order orders otm \
    otm_size out_n out_span output packing page parallel param parameter parameters parts pass path paths pattern \
    per_row period_um perturbations pfd_fs phase_rp phase_rs phi_deg photopic physical_tol pixels plane_deg planes \
    plate plates points pol polarizance polarization polarizer_deg population precision prescription preserve \
    preset probe psf_size pulse pulse_front_delay_fs pupil pupil_b pupil_mm pupil_n pv_waves px py quality query r \
    radius ratio ray ray_b ray_diameter rays reference_c reflectance remove remove_below_nm remove_wavefront \
    requirements residual results retardance1_deg retardance2_deg retardance_deg retardance_max_deg retardance_pct \
    retardance_tol_pct retardances_deg retarder ridge rings rms_spot_um rotation_deg row rows rp rs rss \
    rss_nominal samples scan scene sections seed segments semi_diameter sensor sequence set shelf simplex \
    skip_rows solutions source source_intensity sources spec_deg spectrum spread start starts states status \
    step_fragment steps stokes stop stop_outer stop_plate strategy strehl substrate substrate_nm sum surface \
    surface_mode surfaces sweep system target targets te_total temperatures templates term terms text theta_deg \
    thickness threads threshold through_focus tied tilt time_limit_s title tm_total to to_c tod_fs3 tol tolerance \
    tolerances totals track transmission transpose trials type undo_flip unit units value variables verify \
    verify_rays vertex_mm view voltages warnings wavefront wavelength_nm wavelength_weights wavelengths weights width wl wl_weights \
    wls x y yaml";
const SOURCE: &str = "aim field fields intensity kind luminaire n na name pattern points position radius rays wavelengths";
const PRESCRIPTION: &str = "ambient name rows stop thermal";
const ROW: &str = "aperture array asphere back_medium_of coating coating_taper conic conic_x crystal decenter deformation \
    depolarizer follow front_material front_medium_of global grating grin kind material mesh mirror name \
    nonsequential norm_radius poly qcon radius radius_x reflect_mode scatter semi_diameter stress surface_mode \
    thermal_gradient thickness tilt zernike zernike_set";

/// Edit distance (insert, delete, replace, swap neighbors), for the suggestion.
fn distance(a: &str, b: &str) -> usize {
    let (a, b): (Vec<char>, Vec<char>) = (a.chars().collect(), b.chars().collect());
    let mut d = vec![vec![0usize; b.len() + 1]; a.len() + 1];
    for i in 0..=a.len() {
        for j in 0..=b.len() {
            d[i][j] = if i == 0 || j == 0 { i + j } else {
                let mut m = (d[i - 1][j] + 1).min(d[i][j - 1] + 1).min(d[i - 1][j - 1] + (a[i - 1] != b[j - 1]) as usize);
                if i > 1 && j > 1 && a[i - 1] == b[j - 2] && a[i - 2] == b[j - 1] {
                    m = m.min(d[i - 2][j - 2] + 1);
                }
                m
            };
        }
    }
    d[a.len()][b.len()]
}

fn unknown(o: &Value, names: &str, place: &str, out: &mut Vec<String>) {
    let Some(o) = o.as_object() else { return };
    let mut keys: Vec<&String> = o.keys().collect();
    keys.sort();
    for k in keys {
        if k.starts_with('_') || names.split_whitespace().any(|n| n == k) {
            continue;
        }
        // the first of the nearest names, when it is near
        let near = names.split_whitespace().map(|n| (distance(k, n), n)).min_by_key(|x| x.0).filter(|x| x.0 <= 2 && x.0 < k.chars().count());
        out.push(format!("{place}unknown field `{k}` ignored{}", near.map(|(_, n)| format!(" (did you mean `{n}`?)")).unwrap_or_default()));
    }
}

pub(crate) fn warnings(req: &Value) -> Vec<String> {
    let mut out = vec![];
    unknown(req, REQUEST, "", &mut out);
    unknown(&req["source"], SOURCE, "source: ", &mut out);
    for key in ["prescription", "a", "b"] {
        let p = &req[key];
        if !p["rows"].is_array() {
            continue;
        }
        unknown(p, PRESCRIPTION, &format!("{key}: "), &mut out);
        for (i, r) in p["rows"].as_array().into_iter().flatten().enumerate() {
            unknown(r, ROW, &format!("{key}, row {}: ", i + 1), &mut out);
        }
    }
    out
}
