"""Monte Carlo of a coated achromat with polarization criteria: RMS retardance under
glass stress birefringence and coating-thickness errors, plus the other figures.
"""
import polartrace as pt

AR = pt.coating("MgF2 AR", [pt.layer(pt.catalog("MGF2"), qwot_um=0.55)])
LENS = pt.prescription([
    pt.row(61.47, 6.0, pt.catalog("N-BK7"), 12.7, coating=AR),
    pt.row(-44.64, 2.5, pt.catalog("N-SF11"), 12.7),
    pt.row(-129.94, 95.0, pt.AIR, 12.7, coating=AR),
    pt.row(None, 0.0, pt.AIR)], name="achromat", stop=0)


def main():
    with pt.Engine() as eng:
        r = eng.tolerance(prescription=LENS, wl=0.5876, source=pt.collimated(10.0, fields=[(0, 0), (0, 2)]), n=7,
                          polarization=pt.linear(45), criterion="retardance_rms_deg",
                          tolerances={"stress_nm_per_cm": 5, "coating_frac": 0.02}, monte_carlo={"trials": 200, "seed": 4})
    print("nominal RMS retardance %.4f°" % r["nominal"])
    print("largest sensitivities:")
    for p in r["perturbations"][:5]:
        print("  surface %d %-10s ±%-8g worse by %.4f°" % (p["row"] + 1, p["kind"], p["tolerance"], p["worst"]))
    mc = r["monte_carlo"]
    print("Monte Carlo (%d trials): median %.3f°, 90 %% %.3f°, max %.3f°" % (mc["trials"], mc["p50"], mc["p90"], mc["max"]))
    for k, s in mc["metrics"].items():
        print("  %-20s mean %.4g  p90 %.4g" % (k, s["mean"], s["p90"]))


if __name__ == "__main__":
    main()
