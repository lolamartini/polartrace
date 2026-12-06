"""Parameter sweep: retardance of an overcoated silver fold mirror at 633 nm against the
thickness of its SiO₂ overcoat, at three angles of incidence.

    python examples/overcoat_sweep.py        (writes overcoat_sweep.png if matplotlib is installed)
"""
import polartrace as pt

SILVER = pt.constant(0.13, 3.3)


def mirror_coating(t_nm):
    items = ([pt.layer(pt.catalog("SIO2"), nm=t_nm)] if t_nm > 0 else []) + [pt.layer(SILVER, nm=150)]
    return pt.coating("overcoated silver", items)


def retardance(eng, t_nm, aoi):
    # "from" is a Python keyword, so those fields go in the request dict
    s = eng.coating_scan({"from": aoi, "to": aoi, "steps": 1}, coating=mirror_coating(t_nm), n_in=pt.AIR,
                         n_out=pt.constant(1.5), scan="angle", wl=0.633)
    d = s["phase_rp"][0] - s["phase_rs"][0] + 180.0
    return (d + 180.0) % 360.0 - 180.0


def main():
    thick = [5.0 * i for i in range(0, 41)]
    angles = [30.0, 45.0, 60.0]
    with pt.Engine() as eng:
        curves = {a: [retardance(eng, t, a) for t in thick] for a in angles}
    for a in angles:
        best = min(range(len(thick)), key=lambda i: abs(curves[a][i]))
        print("%2.0f°: retardance %6.2f° bare, smallest |δ| = %.3f° at %.0f nm of SiO2" % (a, curves[a][0], curves[a][best], thick[best]))
    try:
        import matplotlib
        matplotlib.use("Agg")
        import matplotlib.pyplot as plt
    except ImportError:
        return
    fig, ax = plt.subplots(figsize=(6.4, 4))
    for a in angles:
        ax.plot(thick, curves[a], label="%.0f°" % a)
    ax.axhline(0, color="0.6", lw=0.8)
    ax.set_xlabel("SiO₂ overcoat thickness (nm)")
    ax.set_ylabel("Retardance at 633 nm (deg)")
    ax.set_title("Overcoated silver fold mirror")
    ax.legend()
    fig.tight_layout()
    fig.savefig("overcoat_sweep.png", dpi=130)
    print("wrote overcoat_sweep.png")


if __name__ == "__main__":
    main()
