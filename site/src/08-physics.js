  // ───── "The physics": a short, correct explainer behind each demo and section ─────
  // Each entry: t title, lead (one line), idea (paragraphs), eq [formula, what it says], tryit, know, ref (technical-reference heading), open (example to load)
  const fr = (a, b) => '<span class="fr"><span>' + a + '</span><span>' + b + '</span></span>';
  const mx = (...c) => '<span class="mx' + (c.length === 9 ? ' m3' : '') + '">' + c.map((v) => '<span>' + v + '</span>').join('') + '</span>';
  const PH = {
    wp: { t: 'A polarizer and a waveplate',
      lead: 'A polarizer chooses a direction for the field; a waveplate delays one part of it. Together they make any polarization state.',
      idea: ['The polarizer passes the component of the field along its axis, at angle <i>α</i>, so half of unpolarized light gets through, linearly polarized.',
        'A waveplate is a slice of birefringent crystal. Light polarized along its slow axis travels a little slower than light along its fast axis, so after the plate that component lags by the <b>retardance</b> <i>δ</i>: 90° for a quarter-wave plate, 180° for a half-wave plate. Two components in step add up to a line; out of step, to an ellipse.',
        'On the Poincaré sphere a lossless plate is a <b>rotation</b>: by <i>δ</i>, about the axis through its fast-axis state, at longitude 2<i>θ</i> on the equator. That is why the output point swings around a circle as you change the plate.'],
      eq: [['<i>E</i> = (cos <i>α</i>, sin <i>α</i>)', 'the Jones vector after a polarizer at <i>α</i>'],
        ['<i>J</i>(<i>θ</i>, <i>δ</i>) = <i>R</i>(−<i>θ</i>) ' + mx('1', '0', '0', 'e<sup><i>iδ</i></sup>') + ' <i>R</i>(<i>θ</i>)', 'a retarder with its fast axis at <i>θ</i>; <i>R</i> is the 2 × 2 rotation matrix'],
        ['tan 2<i>ψ</i> = ' + fr('<i>S</i><sub>2</sub>', '<i>S</i><sub>1</sub>') + ',&nbsp;&nbsp; sin 2<i>χ</i> = ' + fr('<i>S</i><sub>3</sub>', '<i>S</i><sub>0</sub>'), 'azimuth <i>ψ</i> and ellipticity angle <i>χ</i> from the Stokes vector']],
      tryit: ['Quarter-wave, polarizer at 0°, fast axis at 45°: the state goes to a pole. That is circular light.',
        'Half-wave: the output stays linear, at 2<i>θ</i> − <i>α</i>. The plate mirrors the polarization about its fast axis.',
        'Sweep the fast axis of a quarter-wave plate: the state traces a figure of eight through both poles.'],
      know: ['The plate changes no power, only the state. All the loss is at the polarizer.',
        'Which circular state is called “right” is a convention. Polartrace follows Born &amp; Wolf, looking into the oncoming beam.'],
      ref: '5.7 The Poincaré sphere', open: ['', 'synth', 'Open the retarder solver'] },
    fr: { t: 'Fresnel reflection, Brewster and total reflection',
      lead: 'How much light a bare surface reflects depends on the angle and on whether the field lies in the plane of incidence (p) or across it (s).',
      idea: ['At an interface the field must match on both sides. Solving that for a plane wave gives Fresnel’s amplitude coefficients, different for s and p light.',
        'For p light there is an angle, <b>Brewster’s</b>, where the reflected wave would have to oscillate along its own direction, so nothing is reflected. Inside glass, past the <b>critical angle</b>, no transmitted ray exists: all the light comes back, and s and p return with different phases.',
        'For a metal the index is complex, so the coefficients are complex at every angle. The p–s phase passes 90° at the <b>principal angle</b>, which is what ellipsometers measure.'],
      eq: [['<i>n</i><sub>1</sub> sin <i>θ</i><sub>i</sub> = <i>n</i><sub>2</sub> sin <i>θ</i><sub>t</sub>', 'Snell’s law'],
        ['<i>r</i><sub>s</sub> = ' + fr('<i>n</i><sub>1</sub> cos <i>θ</i><sub>i</sub> − <i>n</i><sub>2</sub> cos <i>θ</i><sub>t</sub>', '<i>n</i><sub>1</sub> cos <i>θ</i><sub>i</sub> + <i>n</i><sub>2</sub> cos <i>θ</i><sub>t</sub>') + ',&nbsp;&nbsp; <i>r</i><sub>p</sub> = ' + fr('<i>n</i><sub>2</sub> cos <i>θ</i><sub>i</sub> − <i>n</i><sub>1</sub> cos <i>θ</i><sub>t</sub>', '<i>n</i><sub>2</sub> cos <i>θ</i><sub>i</sub> + <i>n</i><sub>1</sub> cos <i>θ</i><sub>t</sub>'), 'reflected amplitudes; the power is <i>R</i> = |<i>r</i>|²'],
        ['tan <i>θ</i><sub>B</sub> = ' + fr('<i>n</i><sub>2</sub>', '<i>n</i><sub>1</sub>') + ',&nbsp;&nbsp; sin <i>θ</i><sub>c</sub> = ' + fr('<i>n</i><sub>2</sub>', '<i>n</i><sub>1</sub>'), 'Brewster’s angle; the critical angle (<i>n</i><sub>2</sub> &lt; <i>n</i><sub>1</sub>)'],
        ['tan ' + fr('|Δ|', '2') + ' = ' + fr('cos <i>θ</i> √(sin²<i>θ</i> − <i>n</i>²)', 'sin²<i>θ</i>'), 'the s–p phase step on total reflection, with <i>n</i> = <i>n</i><sub>2</sub>/<i>n</i><sub>1</sub>']],
      tryit: ['Air to glass at 56.6°: <i>R</i><sub>p</sub> drops to zero, so the reflection is purely s-polarized. That is the glare polarizing sunglasses block.',
        'Glass to air past 41.3°: everything is reflected. At 54.6° the phase step is 45°, so two reflections make a quarter-wave: the Fresnel rhomb.',
        'Aluminium: the phase passes 90° near 82°, and <i>R</i><sub>p</sub> dips but never reaches zero.'],
      know: ['The sign of <i>r</i><sub>p</sub> is a convention. Polartrace uses the one where <i>r</i><sub>p</sub> = −<i>r</i><sub>s</sub> at normal incidence.',
        'Transmitted power is not |<i>t</i>|²: it is (<i>n</i><sub>2</sub> cos <i>θ</i><sub>t</sub>)/(<i>n</i><sub>1</sub> cos <i>θ</i><sub>i</sub>)·|<i>t</i>|², because the beam changes width and speed.'],
      ref: '6.1 Isotropic stacks (characteristic matrices)', open: ['Fresnel rhomb: circular from two TIRs', '', 'Open the Fresnel rhomb'] },
    tf: { t: 'An anti-reflection coating',
      lead: 'A film a quarter of a wavelength thick sends back a second reflection half a wave late, which cancels the first.',
      idea: ['Each interface reflects a little. Inside a film of index <i>n</i> and thickness <i>d</i>, the wave from the lower face travels an extra 2<i>nd</i>; at a quarter-wave thickness it returns exactly out of step with the wave from the top face.',
        'The cancellation is complete only when the two reflections are equally strong, which needs a film index of √(<i>n</i><sub>0</sub><i>n</i><sub>s</sub>), about 1.23 on N-BK7. MgF₂ at 1.38 is the nearest durable material, so a single layer still leaves about 1.3 %.',
        'More layers give more freedom. A quarter–half–quarter stack keeps the zero at the design wavelength and spreads the low-reflection band across the visible.'],
      eq: [['<i>M</i> = ' + mx('cos <i>δ</i>', '<i>i</i> sin <i>δ</i> / <i>η</i>', '<i>iη</i> sin <i>δ</i>', 'cos <i>δ</i>') + ',&nbsp;&nbsp; <i>δ</i> = ' + fr('2π <i>n d</i> cos <i>θ</i>', '<i>λ</i>'), 'the characteristic matrix of one layer; <i>η</i> = <i>n</i> cos <i>θ</i> for s, <i>n</i> / cos <i>θ</i> for p'],
        ['(<i>B</i>, <i>C</i>) = <i>M</i><sub>1</sub><i>M</i><sub>2</sub> ⋯ (1, <i>η</i><sub>s</sub>),&nbsp;&nbsp; <i>r</i> = ' + fr('<i>η</i><sub>0</sub><i>B</i> − <i>C</i>', '<i>η</i><sub>0</sub><i>B</i> + <i>C</i>'), 'multiply the layers, then read off the reflected amplitude'],
        ['<i>R</i> = ' + '(' + fr('<i>n</i><sub>0</sub><i>n</i><sub>s</sub> − <i>n</i><sub>f</sub>²', '<i>n</i><sub>0</sub><i>n</i><sub>s</sub> + <i>n</i><sub>f</sub>²') + ')²', 'a single quarter-wave layer at its design wavelength']],
      tryit: ['Uncoated N-BK7 reflects 4.2 %; one MgF₂ layer brings it to 1.3 % at the design wavelength.',
        'Tilt to 45°: the phase thickness shrinks with cos <i>θ</i>, so the curve moves to shorter wavelengths and s and p separate.',
        'Look at the colour: the residual reflection is lowest in the green, so coated lenses look purple.'],
      know: ['Polartrace solves the same matrices at every ray’s own angle, and with crystals in the stack it switches to a 4 × 4 field method.'],
      ref: '6.1 Isotropic stacks (characteristic matrices)', open: ['Coating designer: broadband AR at 0–30°', '', 'Open the coating designer'] },
    sg: { t: 'Spherical aberration of a singlet',
      lead: 'A spherical surface bends rays at the edge of the beam too strongly, so they cross the axis short of the paraxial focus.',
      idea: ['Every ray is refracted exactly by Snell’s law at each surface. Near the axis, sin <i>θ</i> ≈ <i>θ</i> and all rays meet at the paraxial focus. Further out, the sine falls behind the angle and the edge rays focus closer to the lens.',
        'To third order the focus moves with the square of the ray height <i>h</i>, so the blur at the paraxial focus grows with <i>h</i>³. The smallest blur is three quarters of the way from the paraxial to the marginal focus.',
        'How the power is shared between the two surfaces, the <b>bending</b>, changes the aberration a lot. Each surface adds its own; turning the curved side to the parallel beam shares the bending more evenly.'],
      eq: [['<i>n</i><sub>2</sub><b>k</b><sub>2</sub> = <i>n</i><sub>1</sub><b>k</b><sub>1</sub> + (<i>n</i><sub>2</sub> cos <i>θ</i><sub>2</sub> − <i>n</i><sub>1</sub> cos <i>θ</i><sub>1</sub>) <b>n</b>', 'exact refraction in vector form: ray directions <b>k</b>, surface normal <b>n</b>'],
        ['Δ<i>z</i>(<i>h</i>) ≈ <i>a h</i>²,&nbsp;&nbsp; blur ∝ <i>h</i>³', 'third-order longitudinal and transverse spherical aberration'],
        ['<i>q</i> = ' + fr('<i>R</i><sub>2</sub> + <i>R</i><sub>1</sub>', '<i>R</i><sub>2</sub> − <i>R</i><sub>1</sub>') + ',&nbsp;&nbsp; <i>q</i><sub>best</sub> = ' + fr('2(<i>n</i>² − 1)', '<i>n</i> + 2') + ' ≈ 0.74', 'the shape factor, and the bending with least spherical aberration for a distant object']],
      tryit: ['Flat side first gives about four times the blur of convex side first.',
        'Halve the beam radius: the blur shrinks about eight times.',
        'Best form (<i>q</i> = 0.74) beats convex first (<i>q</i> = 1) only slightly. A single lens cannot reach zero: that needs an asphere or a second element.'],
      know: ['The workbench’s Seidel sums give the third-order part, and the ray fans show the full real-ray curve.'],
      ref: '9.3 Third-order (Seidel) sums', open: ['Cooke triplet, three fields', 'ana', 'Open a lens in the workbench'] },
    df: { t: 'Diffraction: the Airy pattern',
      lead: 'Even a perfect lens cannot focus to a point: the finite aperture spreads the light into a central disk and faint rings.',
      idea: ['The field at focus is the Fourier transform of the field across the pupil. For a clear circle that transform is the Airy pattern, whose size is set only by the wavelength and the f-number <i>N</i>.',
        'A central obstruction removes the middle of the pupil. The core gets a little narrower but loses power to the rings, which hurts contrast at middle frequencies.',
        'Defocus adds a phase that grows as <i>ρ</i>² across the pupil. Its effect on the peak, the <b>Strehl ratio</b>, shows long before the spot looks bigger.'],
      eq: [['<i>I</i>(<i>v</i>) = [' + fr('2 <i>J</i><sub>1</sub>(<i>v</i>)', '<i>v</i>') + ']²,&nbsp;&nbsp; <i>v</i> = ' + fr('π <i>r</i>', '<i>λ N</i>'), 'the Airy pattern; the first dark ring is at <i>r</i> = 1.22 <i>λN</i>'],
        ['<i>E</i>(<i>v</i>) ∝ ' + fr('2<i>J</i><sub>1</sub>(<i>v</i>)', '<i>v</i>') + ' − <i>ε</i>² ' + fr('2<i>J</i><sub>1</sub>(<i>εv</i>)', '<i>εv</i>'), 'with an obstruction of radius ratio <i>ε</i>; the peak falls as (1 − <i>ε</i>²)², the power only as 1 − <i>ε</i>²'],
        ['<i>S</i> = [' + fr('sin <i>πu</i>', '<i>πu</i>') + ']²,&nbsp;&nbsp; <i>u</i> = ' + fr('<i>W</i><sub>020</sub>(1 − <i>ε</i>²)', '<i>λ</i>'), 'the Strehl ratio for pure defocus of <i>W</i><sub>020</sub> at the pupil edge']],
      tryit: ['Clear pupil: 83.8 % of the light is inside the first dark ring.',
        'A quarter wave of defocus: Strehl 0.81. Maréchal’s criterion, Strehl 0.8, is the usual line for “diffraction limited”.',
        'Obstruction 0.4: the peak drops to 71 % of a clear pupil’s, while 16 % of the light is blocked.'],
      know: ['The workbench computes the PSF from the full Jones pupil, so polarization aberrations show up in it too.'],
      ref: '9.5 Jones pupil, polarized PSF and transfer functions', open: ['Cassegrain telescope (aluminium mirrors)', 'ana', 'Open a Cassegrain telescope'] },
    cs: { t: 'A conoscopic figure',
      lead: 'In a cone of light, each direction through a crystal plate sees a different retardance. Between polarizers that draws rings and a dark cross.',
      idea: ['The plate is cut across its optic axis, so light along the axis sees no birefringence. Tilted rays travel at an angle to the axis and split into ordinary and extraordinary waves, with a retardance that grows roughly as the square of the angle.',
        'Directions with the same retardance form rings, the <b>isochromes</b>. Where the plane of the ray contains the polarizer’s axis, the light is a pure o or e wave and is not changed, so crossed polarizers stay dark: the cross-shaped <b>isogyres</b>.',
        'In white light each ring is at a different place for each wavelength, so they take the interference colours.'],
      eq: [['<i>T</i> = sin² 2<i>φ</i> · sin² ' + fr('<i>δ</i>', '2'), 'crossed polarizers; <i>φ</i> is the azimuth of the ray’s plane'],
        ['<i>δ</i> ≈ ' + fr('2π <i>d</i> |<i>n</i><sub>e</sub> − <i>n</i><sub>o</sub>|', '<i>λ</i>') + ' · ' + fr('sin² <i>θ</i>', 'cos <i>θ</i>'), 'retardance at internal angle <i>θ</i> to the axis, for a weak birefringence']],
      tryit: ['Make the plate thicker: the rings crowd in, as √(<i>λ</i>/<i>d</i>Δ<i>n</i>).',
        'Calcite needs a plate about twenty times thinner than quartz for the same rings: its birefringence is 0.17 against quartz’s 0.009.',
        'Switch to parallel polarizers: the picture inverts, with a bright cross.'],
      know: ['Real quartz also rotates the polarization along its axis (21.7°/mm at 589 nm), which fills in the middle of the cross. The workbench’s crystal model includes optical activity.'],
      ref: '7.2 Refraction into and out of crystals', open: ['Conoscopic figure: liquid-crystal C-plate', '', 'Open a conoscope'] },
    ly: { t: 'A Lyot birefringent filter',
      lead: 'Each waveplate between parallel polarizers passes a comb of wavelengths. Stack plates of doubling thickness and only every few teeth survive.',
      idea: ['A plate at 45° between parallel polarizers transmits cos²(<i>δ</i>/2): fully where its retardance is a whole number of waves, not at all half-way between. The comb’s spacing shrinks as the plate gets thicker.',
        'Lyot’s trick is to put several such stages in series, each plate twice as thick as the last. The thin plate sets which teeth survive; the thick one sets how narrow they are.',
        'Bernard Lyot built these in the 1930s to photograph the solar corona in the light of one spectral line.'],
      eq: [['<i>T</i> = ∏<sub><i>k</i></sub> cos² ' + fr('π Δ<i>n d</i><sub>0</sub> 2<sup><i>k</i></sup>', '<i>λ</i>') + ' = [' + fr('sin 2<sup><i>N</i></sup><i>x</i>', '2<sup><i>N</i></sup> sin <i>x</i>') + ']²', 'with <i>x</i> = πΔ<i>n d</i><sub>0</sub>/<i>λ</i> and <i>N</i> stages'],
        ['Δ<i>λ</i><sub>FSR</sub> ≈ ' + fr('<i>λ</i>²', 'Δ<i>n d</i><sub>0</sub>') + ',&nbsp;&nbsp; FWHM ≈ 0.443 ' + fr('<i>λ</i>²', 'Δ<i>n d</i><sub>max</sub>'), 'spacing of the passbands, and their width']],
      tryit: ['Add a stage: the passband halves, the spacing stays.',
        'Make the thinnest plate thicker: the teeth move closer together and all get narrower.',
        'Watch the colour: with one wide tooth in the visible the filter looks strongly coloured; with many it looks grey.'],
      know: ['Only the first polarizer costs half of unpolarized light: at a passband’s peak, ideal later stages pass everything. Real polarizers lose a little at every stage.'],
      ref: '5.8 Polarization synthesis: solving for retarders', open: ['Quartz quarter-wave plate', '', 'Open a quartz waveplate'] },
    pe: { t: 'Photoelastic fringes',
      lead: 'Stress makes clear plastic birefringent. Between polarizers each fringe is a contour of equal difference of principal stresses.',
      idea: ['Squeeze a transparent part and its index changes differently along the two principal stress directions. The retardance it builds up is proportional to the difference of the principal stresses and to the thickness: the <b>stress-optic law</b>.',
        'In a plane polariscope the light also goes dark wherever the stress axes line up with the polarizer, the <b>isoclinics</b>. Circular polarizers remove those, leaving the <b>isochromatic</b> fringes alone.',
        'For a disk squeezed across a diameter the stresses are known in closed form (Hertz and Flamant), which makes it the classic calibration specimen.'],
      eq: [['<i>δ</i> = ' + fr('2π <i>C t</i> (<i>σ</i><sub>1</sub> − <i>σ</i><sub>2</sub>)', '<i>λ</i>'), 'the stress-optic law; <i>C</i> is about 78 × 10⁻¹² /Pa for polycarbonate'],
        ['<i>σ</i><sub>1</sub> − <i>σ</i><sub>2</sub> = ' + fr('8<i>P</i>', 'π <i>D t</i>') + ',&nbsp;&nbsp; <i>N</i><sub>0</sub> = ' + fr('8 <i>C P</i>', 'π <i>D λ</i>'), 'at the centre of a disk of diameter <i>D</i> under load <i>P</i>; the fringe order does not depend on the thickness'],
        ['<i>I</i><sub>plane</sub> = sin² 2<i>φ</i> sin² ' + fr('<i>δ</i>', '2') + ',&nbsp;&nbsp; <i>I</i><sub>circular</sub> = sin² ' + fr('<i>δ</i>', '2'), 'dark field; <i>φ</i> is the angle between a stress axis and the polarizer']],
      tryit: ['Raise the load: fringes are born at the load points and move toward the centre.',
        'Plane polariscope: turn the polarizer and the dark isoclinic brushes sweep across the disk.',
        'Monochromatic light: count the black fringes from the edge to read the centre’s fringe order.'],
      know: ['In glass the same effect is much weaker (<i>C</i> ≈ 2.8 × 10⁻¹² /Pa for N-BK7), but enough to spoil a polarimeter. The workbench traces it through lenses.'],
      ref: '7.4 Stress birefringence', open: ['Stress birefringence: edge-clamped window', '', 'Open stress birefringence'] },
    gr: { t: 'A gradient-index rod lens',
      lead: 'A glass rod whose index falls from the axis outward bends rays continuously, so they follow sine waves along it.',
      idea: ['Light slows down where the index is high. With the highest index on the axis, the edges of a wavefront run ahead and the wavefront curves inward: the rod acts as a lens all along its length, with flat faces.',
        'For a parabolic profile every paraxial ray is a sinusoid with the same period, the <b>pitch</b> <i>P</i>. A quarter-pitch rod focuses a parallel beam on its back face; a half pitch images the front face inverted; a full pitch images it upright.',
        'These rods collimate light from optical fibres, relay images down endoscopes, and the eye’s own crystalline lens is a gradient-index lens.'],
      eq: [['<i>n</i>(<i>r</i>) = <i>n</i><sub>0</sub> (1 − ' + fr('<i>g</i>²<i>r</i>²', '2') + ')', 'the parabolic profile; <i>g</i> is the gradient constant'],
        ['<i>r</i>(<i>z</i>) = <i>r</i><sub>0</sub> cos <i>gz</i> + ' + fr('<i>u</i><sub>0</sub>', '<i>g</i>') + ' sin <i>gz</i>,&nbsp;&nbsp; <i>P</i> = ' + fr('2π', '<i>g</i>'), 'paraxial rays in the rod (<i>u</i><sub>0</sub> = slope inside)'],
        ['<i>f</i> = ' + fr('1', '<i>n</i><sub>0</sub> <i>g</i> sin <i>gL</i>') + ',&nbsp;&nbsp; <i>s</i>′ = ' + fr('cos <i>gL</i>', '<i>n</i><sub>0</sub> <i>g</i> sin <i>gL</i>'), 'focal length and back focal distance of a rod of length <i>L</i>'],
        ['NA = √(<i>n</i><sub>0</sub>² − <i>n</i>(<i>a</i>)²) ≈ <i>n</i><sub>0</sub> <i>g a</i>', 'the largest acceptance angle of a rod of radius <i>a</i>']],
      tryit: ['Quarter pitch with a parallel beam: the focus lands on the back face.',
        'Point on the face at quarter pitch: the light leaves collimated. That is a fibre collimator.',
        'Half and full pitch: an inverted, then an upright relay.'],
      know: ['The demo uses the paraxial solution. The workbench integrates the exact ray equation with a fourth-order Runge–Kutta step, through any polynomial profile in <i>r</i> and <i>z</i>, and keeps the polarization.'],
      ref: '7.5 Gradient-index media', open: ['GRIN rod lens: quarter pitch focuses on its back face', '', 'Open the GRIN rod'] },
    bg: { t: 'Blazed, sinusoidal and binary gratings',
      lead: 'The shape of the grooves decides which diffraction order gets the light. A sawtooth can send almost all of it into one.',
      idea: ['A grating’s period fixes where each order goes. The shape of one groove fixes how much light each order gets: the efficiencies are the squared Fourier coefficients of the phase the groove imprints.',
        'A sawtooth adds a phase ramp, like a tiny tilted mirror on each groove. At the <b>blaze wavelength</b> the ramp is exactly one wave deep, and the whole beam goes into the first order. Away from it, the light leaks into neighbouring orders.',
        'A sinusoidal profile (holographic gratings) and a binary one (lithographic gratings) are symmetric, so they split light equally between +1 and −1 and never pass 33.8 % and 40.5 % in either.'],
      eq: [['sin <i>θ</i><sub>m</sub> + sin <i>θ</i><sub>i</sub> = ' + fr('<i>mλ</i>', '<i>d</i>') + ',&nbsp;&nbsp; <i>λ</i><sub>B</sub> = 2<i>d</i> sin <i>θ</i><sub>B</sub>', 'the grating equation, and the blaze wavelength in Littrow'],
        ['<i>η</i><sub>m</sub> = sinc²(<i>m</i> − ' + fr('<i>λ</i><sub>B</sub>', '<i>λ</i>') + ')', 'sawtooth; sinc <i>x</i> = sin π<i>x</i> / π<i>x</i>'],
        ['<i>η</i><sub>m</sub> = <i>J</i><sub>m</sub>²(' + fr('π<i>λ</i><sub>B</sub>', '<i>λ</i>') + ')', 'sinusoid of the same depth'],
        ['<i>η</i><sub>0</sub> = cos²' + fr('π<i>λ</i><sub>B</sub>', '<i>λ</i>') + ',&nbsp;&nbsp; <i>η</i><sub>m odd</sub> = ' + fr('4', '<i>m</i>²π²') + ' sin²' + fr('π<i>λ</i><sub>B</sub>', '<i>λ</i>'), 'binary, half ridge, half groove; even orders are empty']],
      tryit: ['Sawtooth: the first order stays above 50 % from about 0.69 to 1.8 × the blaze wavelength, the classic rule of thumb.',
        'Binary: no light at all in order +2, and half of what leaves order 0 goes to −1.',
        'Raise the line density: orders switch off when they would leave at more than 90°, and the period nears the wavelength.'],
      know: ['This is scalar, thin-grating theory, good when the period is many wavelengths. For fine gratings the efficiencies depend strongly on polarization; the workbench’s RCWA solves Maxwell’s equations exactly for blazed, sinusoidal and slanted profiles.'],
      ref: '8.2 Rigorous coupled-wave analysis (Fourier modal method)', open: ['Grating spectrometer (600 lines/mm, RCWA)', 'grat', 'Open the grating spectrometer'] },
    na: { t: 'Nodal aberrations of a misaligned telescope',
      lead: 'Tilt or decentre one mirror and the aberrations stop being centred on the axis: their zeros, the nodes, move across the field.',
      idea: ['In a centred system each aberration grows from the middle of the field: astigmatism as the square of the field, coma in proportion to it. Each surface contributes its own share, centred on the axis.',
        'Shack and Thompson noticed that when a surface is tilted or decentred, its share is simply centred somewhere else, at a point <i>σ</i> in the field. Adding up the shares, written with complex field coordinates, gives the whole misaligned field.',
        'For astigmatism the sum is a quadratic with two roots, so one central node splits into two: <b>binodal</b> astigmatism. In an aplanatic telescope the comas of the two mirrors cancel on axis; misalign the secondary and what is left is the same everywhere: <b>field-constant coma</b>, the telltale sign of a decentred secondary.'],
      eq: [['<i>H</i> = (<i>H</i><sub>x</sub> + <i>iH</i><sub>y</sub>) / <i>H</i><sub>max</sub>', 'the field as a complex number'],
        ['<i>A</i>(<i>H</i>) = Σ<sub><i>j</i></sub> <i>W</i><sub>222<i>j</i></sub> (<i>H</i> − <i>σ</i><sub><i>j</i></sub>)²', 'astigmatism; the line’s angle is ½ arg <i>A</i>'],
        ['<i>C</i>(<i>H</i>) = Σ<sub><i>j</i></sub> <i>W</i><sub>131<i>j</i></sub> (<i>H</i> − <i>σ</i><sub><i>j</i></sub>) → −Σ<sub><i>j</i></sub> <i>W</i><sub>131<i>j</i></sub> <i>σ</i><sub><i>j</i></sub>', 'coma; constant when the system is aplanatic (Σ<i>W</i><sub>131<i>j</i></sub> = 0)']],
      tryit: ['Decentre 0: astigmatism vanishes only at the centre and grows outward.',
        'Decentre the secondary: two nodes appear and separate along the decentre’s direction.',
        'Switch to coma: the same comet everywhere, pointing along the decentre.'],
      know: ['The two mirrors’ shares here are illustrative. The workbench’s full-field view fits these forms to real-ray wavefronts of any prescription and reports where the nodes are.'],
      ref: '9.6a Full-field aberrations and nodal aberration theory (`nodal_aberrations`)', open: ['Tilted lens: nodal aberrations move off axis', '', 'Open the tilted lens'] },

    sc: { t: 'Stray light: scatter in a real lens',
      lead: 'Polished glass is never perfect. A little light leaves every surface in the wrong direction, and some of it finds the detector.',
      idea: ['Roughness, dust and digs on a surface send a small fraction of the light, the <b>total integrated scatter</b>, away from the specular ray. How it spreads is the surface’s <b>BSDF</b>: a polished surface scatters mostly close to the specular direction, dust scatters almost evenly in all directions.',
        'Monte Carlo ray tracing follows millions of rays. At a scattering surface each ray is either passed on specularly or sent out in a random direction drawn from the BSDF. Rays that hit the barrel are absorbed or, with the paint’s small reflectance, scattered again. Whatever reaches the detector is counted.',
        'A bright source outside the field is the worst case: its image misses the detector, yet scattered light still arrives. That glow lowers contrast, which is why lens barrels are black and grooved, and why lenses have hoods.'],
      eq: [['TIS ≈ (' + fr('2π (<i>n</i> − 1) <i>σ</i>', '<i>λ</i>') + ')²', 'scatter from a refracting surface of RMS roughness <i>σ</i>, at normal incidence (a mirror: 4π<i>σ</i>/<i>λ</i>)'],
        ['BSDF = <i>b</i><sub>0</sub> [1 + (' + fr('|<i>β</i> − <i>β</i><sub>0</sub>|', '<i>l</i>') + ')²]<sup><i>s</i>/2</sup>', 'the Harvey model of a polished surface; <i>β</i> = sin <i>θ</i>, <i>β</i><sub>0</sub> the specular direction'],
        ['BRDF = ' + fr('<i>ρ</i>', 'π'), 'a Lambertian surface such as matte black paint, total reflectance <i>ρ</i>']],
      tryit: ['Source at 0°: a sharp image with a faint halo. Switch from polished to dusty and the halo turns into a broad veil.',
        'Source at 15°: the image is off the detector, yet light still arrives. Change the barrel from black to bare metal and watch it grow.',
        'Scatter at the back face instead of the front: closer to the detector, so more of it lands there.'],
      know: ['The demo is a two-dimensional slice and ignores surface reflections. The workbench traces in 3-D, keeps the polarization of every scattered ray, and separates ghosts from scatter on the detector.'],
      ref: '11.3 Scatter models', open: ['Stray light: scatter from a dusty doublet', 'ghost', 'Open the stray-light example'] },

    // sections
    build: { t: 'Polarization ray tracing',
      lead: 'Every ray carries a 3 × 3 matrix that records what each surface did to its polarization.',
      idea: ['At an interface, the Fresnel coefficients (or a coating’s, a crystal’s or a grating’s) act on the field components across (s) and in (p) the plane of incidence. That plane is different for every ray and every surface.',
        'The polarization ray-tracing matrix <i>P</i> writes each interaction in global x, y, z coordinates, so the matrices of a whole path simply multiply. At the exit pupil the matrices of all the rays form the <b>Jones pupil</b>, from which the polarized image follows.'],
      eq: [['<i>P</i> = <i>O</i><sub>out</sub> ' + mx('<i>t</i><sub>s</sub>', '0', '0', '0', '<i>t</i><sub>p</sub>', '0', '0', '0', '1') + ' <i>O</i><sub>in</sub><sup>−1</sup>,&nbsp;&nbsp; <i>O</i> = [<b>ŝ</b>, <b>p̂</b>, <b>k̂</b>]', 'one interaction, from the local s–p bases of the ray in and out'],
        ['<i>P</i><sub>total</sub> = <i>P</i><sub><i>N</i></sub> ⋯ <i>P</i><sub>2</sub> <i>P</i><sub>1</sub>', 'a whole path']],
      tryit: ['Open the Wollaston prism: one ray splits into two orthogonal polarizations.', 'Open the Maltese cross: an uncoated fast lens between crossed polarizers leaks light in a cross.'],
      know: ['Diattenuation, retardance and depolarization of any path follow from <i>P</i>; the Mueller matrix too.'],
      ref: '5.1 Local bases and the PRT matrix of one interaction', open: ['Wollaston prism', '', 'Open the Wollaston prism'] },
    analyse: { t: 'The image from the Jones pupil',
      lead: 'The point spread function is the Fourier transform of the pupil, polarization included.',
      idea: ['At the exit pupil each ray has an amplitude, a phase (the wavefront error) and a Jones matrix. Fourier-transforming each element of that 2 × 2 pupil gives the <b>amplitude response matrix</b>, the polarized PSF.',
        'For unpolarized light the image is the sum of the four elements’ intensities. The MTF is the magnitude of the PSF’s Fourier transform, normalised at zero frequency.'],
      eq: [['<i>A</i><sub><i>ij</i></sub>(<i>x</i>, <i>y</i>) = ℱ{ <i>J</i><sub><i>ij</i></sub>(<i>u</i>, <i>v</i>) }', 'the amplitude response matrix'],
        ['PSF<sub>unpol</sub> = ½ Σ<sub><i>ij</i></sub> |<i>A</i><sub><i>ij</i></sub>|²,&nbsp;&nbsp; MTF = ' + fr('|ℱ{PSF}|', 'ℱ{PSF}(0)'), 'unpolarized PSF and the modulation transfer function'],
        ['<i>S</i> ≈ e<sup>−(2π<i>σ</i><sub>W</sub>/<i>λ</i>)²</sup>', 'Strehl ratio from the RMS wavefront error (Maréchal)']],
      tryit: ['Open the triplet’s MTF and change a field angle.', 'The image simulation shows a scene through a Cassegrain between crossed polarizers.'],
      know: ['Polarization aberrations matter most in fast systems and in anything with polarizers: they show up as leakage and as a wider PSF.'],
      ref: '9.5 Jones pupil, polarized PSF and transfer functions', open: ['Cooke triplet, three fields', 'ana', 'Open the triplet'] },
    improve: { t: 'Damped least squares',
      lead: 'The optimiser treats every target as a residual and moves all variables at once to shrink their weighted sum of squares.',
      idea: ['Each operand (a focal length, a spot size, a retardance) is a residual <i>f</i><sub><i>i</i></sub> with a weight. The Jacobian <i>J</i>, how every residual changes with every variable, is found by small finite differences.',
        'A pure Gauss–Newton step can overshoot badly in lens design, so a damping term <i>μ</i> blends it with a cautious gradient step, raised after a bad step and lowered after a good one (Levenberg–Marquardt).'],
      eq: [['Φ = Σ<sub><i>i</i></sub> <i>w</i><sub><i>i</i></sub> <i>f</i><sub><i>i</i></sub>²', 'the merit function'],
        ['Δ<b>x</b> = −(<i>J</i><sup>T</sup><i>WJ</i> + <i>μ D</i>)<sup>−1</sup> <i>J</i><sup>T</sup><i>W</i><b>f</b>,&nbsp;&nbsp; <i>D</i> = diag(<i>J</i><sup>T</sup><i>WJ</i>)', 'one damped least-squares step']],
      tryit: ['Open the coating designer: the same algorithm fits layer thicknesses to a reflectance target.'],
      know: ['Least squares finds the nearest minimum. Multi-start and glass substitution look further afield, at more cost.'],
      ref: '13.2 Damped least squares (Levenberg–Marquardt)', open: ['Coating designer: broadband AR at 0–30°', 'coat', 'Open the coating designer'] },
    check: { t: 'Ghosts and Monte Carlo tolerancing',
      lead: 'Weak reflections add up to ghost images, and small manufacturing errors add up to a yield.',
      idea: ['Every surface reflects a little. A ghost is light reflected twice, so its power is about the product of two reflectances: two 1 % surfaces give 10⁻⁴. Polartrace splits each ray at every interface and ranks the paths that reach the detector.',
        'Tolerancing asks what fraction of built lenses meet the specification. A Monte Carlo draws every error from its distribution, refocuses (or applies other compensators), and scores the result. A first-order sensitivity table shows which tolerance matters most.'],
      eq: [['<i>P</i><sub>ghost</sub> ≈ <i>P</i><sub>0</sub> <i>R</i><sub><i>i</i></sub> <i>R</i><sub><i>j</i></sub> ∏ <i>T</i>', 'a two-reflection ghost'],
        ['<i>σ</i><sub>M</sub>² ≈ Σ<sub><i>k</i></sub> (∂<i>M</i>/∂<i>x</i><sub><i>k</i></sub>)² <i>σ</i><sub><i>k</i></sub>²', 'the root-sum-square estimate of a metric’s spread']],
      tryit: ['The pancake lens’s six-reflection ghost: the folded design makes extra trips between its half mirror and reflective polarizer.'],
      know: ['The RSS estimate assumes small, independent, linear errors. The Monte Carlo needs none of that, which is why it decides the yield.'],
      ref: '14.3 Monte Carlo and compensators', open: ['Pancake fold (demo)', 'ghost', 'Open the pancake lens'] },
    solver: { t: 'Waveplates as rotations of the sphere',
      lead: 'Every lossless polarization element is a rotation of the Poincaré sphere, so finding waveplates is solving for rotations.',
      idea: ['A retarder of retardance <i>δ</i> with its fast axis at <i>θ</i> rotates the sphere by <i>δ</i> about the axis through the point 2<i>θ</i> on the equator. A rotator turns it about the poles.',
        'Any rotation can be written as three simpler ones. Quarter, half and quarter-wave plates at the right angles reach every possible retarder (Simon and Mukunda), and two variable retarders do it too.',
        'Taking a state round a closed loop adds a <b>geometric phase</b> equal to half the solid angle the loop encloses (Pancharatnam). The solver reports it for every solution.'],
      eq: [['<i>J</i> = e<sup>−<i>i</i>(<i>δ</i>/2) <b>â</b>·<b>σ</b></sup>', 'a retarder as a rotation by <i>δ</i> about the axis <b>â</b> (<b>σ</b>: the Pauli matrices)'],
        ['|<i>γ</i>| = Ω / 2', 'Pancharatnam’s geometric phase for a loop enclosing solid angle Ω']],
      tryit: ['Connect horizontal to right-circular: one quarter-wave plate is the obvious answer; the solver lists every family of answers.', 'Design a half-wave plate achromat: three plates in Pancharatnam’s arrangement hold the retardance across a band.'],
      know: ['Real plates have retardance that falls as 1/<i>λ</i> (or follows a crystal’s dispersion) and mounting errors; the tolerance view measures both.'],
      ref: '5.8 Polarization synthesis: solving for retarders', open: ['', 'synth', 'Open the retarder solver'] },
    glass: { t: 'Glass maps and colour correction',
      lead: 'Two numbers, the index and the Abbe number, place a glass on the map; a third, the partial dispersion, decides apochromats.',
      idea: ['The Abbe number measures how little a glass disperses. A positive crown with a high <i>V</i> and a negative flint with a low <i>V</i> can bring two colours to the same focus: an achromat.',
        'What remains, the secondary spectrum, depends on how differently the glasses disperse in the blue. Matching or deliberately mismatching the partial dispersion <i>P</i><sub>g,F</sub> is how apochromats bring three colours together.'],
      eq: [['<i>V</i><sub>d</sub> = ' + fr('<i>n</i><sub>d</sub> − 1', '<i>n</i><sub>F</sub> − <i>n</i><sub>C</sub>') + ',&nbsp;&nbsp; <i>P</i><sub>g,F</sub> = ' + fr('<i>n</i><sub>g</sub> − <i>n</i><sub>F</sub>', '<i>n</i><sub>F</sub> − <i>n</i><sub>C</sub>'), 'Abbe number and partial dispersion'],
        [fr('<i>φ</i><sub>1</sub>', '<i>V</i><sub>1</sub>') + ' + ' + fr('<i>φ</i><sub>2</sub>', '<i>V</i><sub>2</sub>') + ' = 0', 'the thin achromat condition, for element powers <i>φ</i>'],
        ['|Δ<i>f</i>| ≈ <i>f</i> ' + fr('|<i>P</i><sub>1</sub> − <i>P</i><sub>2</sub>|', '<i>V</i><sub>1</sub> − <i>V</i><sub>2</sub>'), 'secondary spectrum of a thin achromat (g light against F and C)']],
      tryit: ['Open the glass map and switch to partial dispersion: the “normal line” and the glasses that leave it.'],
      know: ['The equivalents are matched on <i>n</i><sub>d</sub>, <i>V</i><sub>d</sub> and <i>P</i><sub>g,F</sub> together, so a substitute keeps the colour correction.'],
      ref: '14.12 Glass map and equivalents (Materials tab)', open: ['Cooke triplet, three fields', '', 'Open the triplet'] },
    thermal: { t: 'Focus over temperature',
      lead: 'Warm a lens and its glass expands and changes index; warm the barrel and the spacings grow. Athermal design balances the two.',
      idea: ['A thin lens’s power depends on its curvature and on <i>n</i> − 1. Expansion flattens the curves (longer focus); most glasses also raise their index (shorter focus). The net change of focal length per kelvin is the glass’s thermo-optic constant.',
        'The image plane moves with the mount. The design is passively athermal when the focus and the mount move together, within the depth of focus.'],
      eq: [[fr('1', '<i>f</i>') + fr('d<i>f</i>', 'd<i>T</i>') + ' = <i>α</i><sub>g</sub> − ' + fr('1', '<i>n</i> − 1') + fr('d<i>n</i>', 'd<i>T</i>'), 'a thin lens in air (<i>n</i> and d<i>n</i>/d<i>T</i> relative to air)'],
        [fr('d<i>n</i><sub>abs</sub>', 'd<i>T</i>') + ' = ' + fr('<i>n</i>² − 1', '2<i>n</i>') + ' (<i>D</i><sub>0</sub> + 2<i>D</i><sub>1</sub>Δ<i>T</i> + 3<i>D</i><sub>2</sub>Δ<i>T</i>² + ' + fr('<i>E</i><sub>0</sub> + 2<i>E</i><sub>1</sub>Δ<i>T</i>', '<i>λ</i>² − <i>λ</i><sub>TK</sub>²') + ')', 'Schott’s model of the index change'],
        ['DOF ≈ ±2 <i>λ N</i>²', 'depth of focus at f-number <i>N</i>']],
      tryit: ['Change the mount from aluminium to steel or invar and read the drift against the depth of focus.'],
      know: ['The air index also changes with temperature; Polartrace holds it fixed, so air-spaced designs over large ranges are slightly optimistic.'],
      ref: '14.6 Thermal sweep (`thermal_sweep`)', open: ['', 'env', 'Open Thermal &amp; laser'] },
    laser: { t: 'Gaussian beams and ghost foci',
      lead: 'A laser beam is a Gaussian; through any lens it stays one, and a ghost reflection can bring it to a tight focus inside the optics.',
      idea: ['A Gaussian beam is described by one complex number <i>q</i>, which holds its width and its wavefront curvature. Through a lens, a gap or a mirror it transforms with the same ABCD matrices as a paraxial ray.',
        'A ghost bounces off two surfaces. Its power is small, but if it comes to focus inside glass or on a coating, the energy per area can exceed the damage threshold.'],
      eq: [[fr('1', '<i>q</i>') + ' = ' + fr('1', '<i>R</i>') + ' − <i>i</i>' + fr('<i>λ</i>', 'π <i>n w</i>²') + ',&nbsp;&nbsp; <i>q</i>′ = ' + fr('<i>Aq</i> + <i>B</i>', '<i>Cq</i> + <i>D</i>'), 'the beam parameter and its ABCD law'],
        ['<i>F</i><sub>0</sub> = ' + fr('2<i>E</i>', 'π <i>w</i>²'), 'peak fluence of a Gaussian pulse of energy <i>E</i> and radius <i>w</i> (1/e²)']],
      tryit: ['In the doublet, the ghost focusing 7.6 mm behind the lens is weak, yet 30 times over the threshold at 10 mJ.'],
      know: ['Use M² for real beams: the waist grows by M and the far-field divergence by M as well.'],
      ref: '14.7 Laser ghost focus (`ghost_focus`)', open: ['', 'env', 'Open the laser check'] },
    tol: { t: 'Tolerancing a waveplate design',
      lead: 'Each plate has a mounting error and a retardance error. A Monte Carlo builds thousands of copies and counts how many work.',
      idea: ['Each simulated build draws every plate’s axis error and retardance error from its distribution, multiplies the Jones matrices, and measures how far the output state lands from the target on the Poincaré sphere.',
        'The fraction within the specification is the yield. A first-order budget, the share of the variance each error causes, shows where a tighter tolerance pays.'],
      eq: [['<i>J</i> = ∏<sub><i>k</i></sub> <i>J</i>(<i>θ</i><sub><i>k</i></sub> + Δ<i>θ</i><sub><i>k</i></sub>, <i>δ</i><sub><i>k</i></sub>(1 + <i>ε</i><sub><i>k</i></sub>))', 'one random build'],
        ['share<sub><i>k</i></sub> = ' + fr('(∂<i>e</i>/∂<i>x</i><sub><i>k</i></sub>)² <i>σ</i><sub><i>k</i></sub>²', 'Σ<sub><i>j</i></sub> (∂<i>e</i>/∂<i>x</i><sub><i>j</i></sub>)² <i>σ</i><sub><i>j</i></sub>²'), 'the error budget']],
      tryit: ['Tighten only the largest contributor and re-run: the yield jumps more than tightening everything a little.'],
      know: ['The budget is linear and the Monte Carlo is not; when they disagree, believe the Monte Carlo.'],
      ref: '5.9 Monte Carlo tolerancing of a retarder sequence (`pol_synth`, mode `tolerance`)', open: ['', 'synth', 'Open the retarder solver'] },
    meas: { t: 'Measured Mueller matrices',
      lead: 'A measured Mueller matrix must describe a physical device. Check it, decompose it, then fit a model to it.',
      idea: ['Not every 4 × 4 matrix is a possible optical element. Cloude’s test builds a Hermitian coherency matrix from the 16 elements; the device is physical only if its four eigenvalues are all non-negative. Noise and drift can break this, and the nearest physical matrix is found by clipping the negative eigenvalues.',
        'The Lu–Chipman decomposition splits any physical matrix into a diattenuator, a retarder and a depolarizer, so the retardance and the axis of a film can be read off directly.'],
      eq: [['<i>H</i> = ¼ Σ<sub><i>ij</i></sub> <i>M</i><sub><i>ij</i></sub> (<i>σ</i><sub><i>i</i></sub> ⊗ <i>σ</i><sub><i>j</i></sub><sup>*</sup>),&nbsp;&nbsp; eig(<i>H</i>) ≥ 0', 'Cloude’s criterion'],
        ['<i>M</i> = <i>M</i><sub>Δ</sub> <i>M</i><sub>R</sub> <i>M</i><sub>D</sub>,&nbsp;&nbsp; <i>D</i> = ' + fr('√(<i>m</i><sub>01</sub>² + <i>m</i><sub>02</sub>² + <i>m</i><sub>03</sub>²)', '<i>m</i><sub>00</sub>'), 'the Lu–Chipman decomposition and the diattenuation']],
      tryit: ['Load the example tilt scan and fit the film: in-plane and out-of-plane retardance come out with their uncertainties.'],
      know: ['A fit is only as good as its model: check the residual maps before trusting the parameters.'],
      ref: '5.10 Importing measured Mueller matrices (`mueller_data`, mode `parse`)', open: ['', 'meas', 'Open the measured-data view'] },
    null: { t: 'Testing an asphere with a hologram',
      lead: 'An interferometer compares a surface with a sphere. A computer-generated hologram reshapes the test wave so an asphere looks like a sphere.',
      idea: ['At its centre of curvature a sphere sends every ray straight back. An asphere does not: the returning wave departs from the sphere, and when the fringes get too dense to count the test fails.',
        'A <b>CGH</b> is a phase plate with curved, unevenly spaced lines. Placed between the interferometer’s focus and the mirror, it bends each ray so that it meets the surface along its normal. The light retraces its path, and a perfect asphere gives a null: no fringes at all.',
        'Polartrace designs the phase from the surface normals, then builds the whole test as a prescription and traces it to check the residual.'],
      eq: [['<i>W</i>(<i>r</i>) = ' + fr('2', '<i>λ</i>') + ' ( |<i>P</i>(<i>r</i>) − <i>F</i>| − <i>R</i><sub>bfs</sub> )', 'the double-pass departure from the best-fit sphere, in waves'],
        [fr('d<i>φ</i>', 'd<i>h</i>') + ' = ' + fr('2π', '<i>λ</i>') + ' (<i>b</i><sub><i>r</i></sub> − <i>a</i><sub><i>r</i></sub>)', 'the CGH phase gradient that turns each incoming ray (<i>a</i>) into the surface normal (<i>b</i>)'],
        ['<i>W</i><sub>PV</sub> ≈ ' + fr('<i>a</i>⁴', '32 <i>R</i>³') + ' (surface)', 'third-order departure of a paraboloid of semi-aperture <i>a</i>']],
      tryit: ['The f/4 paraboloid departs 3.04 µm from its best-fit sphere: 9.6 waves double pass. The CGH brings that to 2 × 10⁻⁵ waves.', 'Move the CGH closer to the focus: smaller plate, denser lines.'],
      know: ['Not covered: substrate and writing errors, alignment marks, and the other orders a real CGH sends out.'],
      ref: '9.8 Interferometric null tests (`null_test`)', open: ['Null test: f/4 paraboloid with a CGH', '', 'Open the null test'] },
    nat: null, // filled below: the same as na
    grin: null,
    abs: { t: 'Glass that absorbs',
      lead: 'Light loses power exponentially along its path inside an absorbing glass, at a rate set by the imaginary part of the index.',
      idea: ['A complex index <i>n</i> + <i>iκ</i> makes the wave decay as it travels. Polartrace applies that decay to every straight piece of every ray inside a medium, so a thick prism, a filter glass or an infrared material removes the right share of light.',
        'Catalogues quote the internal transmittance <i>τ</i> through a stated thickness; Polartrace turns it into <i>κ</i> at each wavelength.'],
      eq: [['<i>T</i><sub>int</sub> = e<sup>−4π<i>κL</i>/<i>λ</i></sup>', 'Beer–Lambert along a path of length <i>L</i>'],
        ['<i>κ</i> = −' + fr('<i>λ</i> ln <i>τ</i>', '4π <i>d</i>'), 'from a catalogue’s internal transmittance <i>τ</i> over thickness <i>d</i>']],
      tryit: ['Load a Zemax glass catalogue with transmission data, or a material with n and k, and compare a thin and a thick lens.'],
      know: ['The built-in Sellmeier glasses have <i>κ</i> = 0. Absorption also reaches the gradient-index media, through their base glass.'],
      ref: '4.3 Optical path', open: ['', 'mat', 'Open Materials'] },
    taper: { t: 'Coatings that thin toward the edge',
      lead: 'Evaporated films are thinner where a curved surface tilts away from the source, and that changes the coating at a steep lens edge.',
      idea: ['In a coating chamber the vapour arrives roughly along the lens axis. Where the surface is tilted by <i>θ</i>, the same flux spreads over more area, so the film is thinner, by about cos <i>θ</i>.',
        'Polartrace scales every layer at each ray’s intercept and then solves the stack at that ray’s angle, so both effects, the thinner film and the steeper incidence, reach the reflectance, the retardance and the diattenuation.'],
      eq: [['<i>f</i>(<i>θ</i>) = |cos <i>θ</i>|<sup><i>p</i></sup> (1 + <i>a</i><sub>2</sub> sin²<i>θ</i> + <i>a</i><sub>4</sub> sin⁴<i>θ</i>)', 'thickness factor; <i>θ</i> is the angle between the surface normal and the axis']],
      tryit: ['On a fast lens, compare the edge reflectance with and without a taper: the design wavelength of an AR coating moves to the blue at the edge.'],
      know: ['<i>p</i> = 1 is the usual first guess; fit <i>a</i><sub>2</sub> and <i>a</i><sub>4</sub> to a measurement on a witness part.'],
      ref: '6.5 Coating thickness across a surface', open: ['', 'coat', 'Open Coatings'] },
    grat: { t: 'Rigorous gratings: RCWA',
      lead: 'When a grating’s period nears the wavelength, only Maxwell’s equations give the efficiencies. RCWA solves them layer by layer.',
      idea: ['Inside a periodic layer the field and the permittivity are written as Fourier series across the period. Each layer becomes an eigenvalue problem, and the layers are joined by matching the fields at their boundaries.',
        'A blazed, sinusoidal or slanted groove is cut into thin slices, each a simple ridge pattern: a staircase that converges to the real profile as the slices increase. The enhanced transmittance matrix keeps the many-layer product numerically stable.',
        'Li’s factorization rules make the TM case converge as fast as TE.'],
      eq: [['<i>k</i><sub><i>x,m</i></sub> = <i>k</i><sub>0</sub> sin <i>θ</i><sub>i</sub> + <i>m</i> ' + fr('2π', '<i>d</i>'), 'the Floquet orders: one plane wave per diffraction order'],
        ['Σ<sub><i>m</i></sub> (<i>η</i><sub><i>R,m</i></sub> + <i>η</i><sub><i>T,m</i></sub>) = 1', 'energy balance for a lossless grating, checked on every run']],
      tryit: ['In the Gratings tab, choose a sawtooth profile and raise the slices until the efficiencies stop changing.', 'A slanted grating sends light preferentially one way, which is how AR waveguide couplers work.'],
      know: ['The profiles are staircases of isotropic slices. Liquid-crystal and other anisotropic gratings use their own model.'],
      ref: '8.2 Rigorous coupled-wave analysis (Fourier modal method)', open: ['Grating spectrometer (600 lines/mm, RCWA)', 'grat', 'Open the grating spectrometer'] },
    house: { t: 'Stray light from the housing',
      lead: 'Light that hits the inside of the barrel is not gone: a few per cent scatters back toward the detector.',
      idea: ['With housing walls switched on, the barrel, spacers and retaining ring become surfaces of the non-sequential trace. They absorb most of the light and scatter the rest like matte paint, equally bright from every angle (Lambertian).',
        'Rather than splitting every scattered ray into many children, each hit sends out one ray in a random direction, chosen with the right probability and weight. On average it is the same answer, at more than twice the speed.'],
      eq: [['BRDF = ' + fr('<i>ρ</i>', 'π'), 'a Lambertian surface of total reflectance <i>ρ</i>'],
        ['<i>p</i>(<i>θ</i>) d<i>Ω</i> = ' + fr('cos <i>θ</i>', 'π') + ' d<i>Ω</i>', 'the direction of the one scattered ray, drawn cosine-weighted']],
      tryit: ['Compare black paint (5 %) with bare metal (10 %) and read the share of the detector’s light that came off the walls.'],
      know: ['The walls are smooth turned parts: threads, vanes and measured BRDFs are not modelled. Add vanes as extra parts.'],
      ref: '11.3 Scatter models', open: ['Stray light: scatter from a dusty doublet', 'ghost', 'Open the stray-light example'] },
  };
  PH.nat = PH.na; PH.grin = PH.gr;
  const GH = 'https://github.com/lolamartini/polartrace/blob/main/docs/technical-reference.md';
  const anchor = (h) => '#' + h.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');
  let px = null, pxBack = null;
  function physOpen(key, back) {
    const p = PH[key]; if (!p) return;
    pxBack = back || null;
    if (!px) {
      px = document.createElement('div'); px.className = 'px'; px.setAttribute('role', 'dialog'); px.setAttribute('aria-modal', 'true'); px.setAttribute('aria-labelledby', 'px-t');
      px.addEventListener('click', (e) => { if (e.target === px || e.target.closest('[data-pxclose]')) physClose(); else if (e.target.closest('[data-open]')) physClose(true); });
      px.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Escape') { e.preventDefault(); physClose(); return; }
        if (e.key === 'Tab') { const f = [...px.querySelectorAll('button,a[href]')]; const i = f.indexOf(document.activeElement); if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); } else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); } }
      });
    }
    const list = (a) => '<ul>' + a.map((x) => '<li>' + x + '</li>').join('') + '</ul>';
    const op = p.open ? '<button class="btn go" type="button" data-open="' + p.open[0].replace(/"/g, '&quot;') + '"' + (p.open[1] && !['synth', 'meas', 'lc', 'glassmap', 'mtf'].includes(p.open[1]) ? ' data-tab="' + p.open[1] + '"' : p.open[1] ? ' data-view="' + p.open[1] + '"' : '') + '><svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M4.5 2.6v10.8L13 8z"/></svg>' + p.open[2] + '</button>' : '';
    px.innerHTML = '<div class="pxc"><div class="pxh"><p class="kicker">The physics</p><h2 id="px-t">' + p.t + '</h2><button class="pxx" type="button" data-pxclose aria-label="Close"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg></button></div>'
      + '<div class="pxb"><p class="lead">' + p.lead + '</p>'
      + '<h3>What is going on</h3>' + p.idea.map((x) => '<p>' + x + '</p>').join('')
      + '<h3>The equations</h3><div class="eqs">' + p.eq.map(([f, c]) => '<div class="eq"><div class="f">' + f + '</div><div class="c">' + c + '</div></div>').join('') + '</div>'
      + '<div class="pxg"><div><h3>Try this</h3>' + list(p.tryit) + '</div><div><h3>Good to know</h3>' + list(p.know) + '</div></div></div>'
      + '<div class="pxf">' + op + '<a class="btn ghost" href="' + GH + anchor(p.ref) + '" target="_blank" rel="noopener">Full derivation: technical reference §' + p.ref.split(' ')[0] + '</a></div></div>';
    (document.fullscreenElement || document.body).append(px);
    px.classList.add('on'); document.body.classList.add('px-open');
    px.querySelector('.pxc').scrollTop = 0; px.querySelector('.pxx').focus({ preventScroll: true });
  }
  function physClose(keepFocus) {
    if (!px || !px.classList.contains('on')) return;
    px.classList.remove('on'); document.body.classList.remove('px-open');
    if (!keepFocus && pxBack) pxBack.focus({ preventScroll: true });
  }
  document.addEventListener('click', (e) => { const b = e.target.closest('[data-phys]'); if (b) { e.preventDefault(); e.stopPropagation(); physOpen(b.dataset.phys, b); } }, true);

  // the carousel: native scroll-snap does the swiping; arrows, dots, keys and mouse drag drive it too
  const track = $('#track'), slides = [...track.querySelectorAll('.slide')], dots = [...document.querySelectorAll('.dots button')];
  let cur = 0;
  const goTo = (i) => { i = Math.max(0, Math.min(slides.length - 1, i)); const s = slides[i]; track.scrollTo({ left: s.offsetLeft - (track.clientWidth - s.clientWidth) / 2, behavior: reduce ? 'auto' : 'smooth' }); };
  function setCur(i) {
    cur = i; slides.forEach((s, k) => { s.classList.toggle('on', k === i); s.setAttribute('aria-hidden', k === i ? 'false' : 'true'); s.inert = k !== i; });
    dots.forEach((b, k) => b.setAttribute('aria-current', k === i ? 'true' : 'false'));
    $('#dprev').disabled = i === 0; $('#dnext').disabled = i === slides.length - 1;
  }
  const nearest = () => { const c = track.scrollLeft + track.clientWidth / 2; let best = 0, bd = 1e9; slides.forEach((s, k) => { const dd = Math.abs(s.offsetLeft + s.clientWidth / 2 - c); if (dd < bd) { bd = dd; best = k; } }); return best; };
  let full = false, hold = 0; // hold: ignore the scroll events a change of layout makes
  const now = () => performance.now();
  track.addEventListener('scroll', () => { if (now() < hold) return; const i = nearest(); if (i !== cur) setCur(i); }, { passive: true });
  const jump = (k) => { const sb = track.style.scrollBehavior; track.style.scrollBehavior = 'auto'; const s = slides[k]; track.scrollLeft = s.offsetLeft - (track.clientWidth - s.clientWidth) / 2; track.style.scrollBehavior = sb; setCur(k); };
  $('#dprev').addEventListener('click', () => goTo(cur - 1)); $('#dnext').addEventListener('click', () => goTo(cur + 1));
  dots.forEach((b) => b.addEventListener('click', () => goTo(+b.dataset.i)));
  track.addEventListener('keydown', (e) => { if (e.target !== track) return; if (e.key === 'ArrowRight') { e.preventDefault(); goTo(cur + 1); } if (e.key === 'ArrowLeft') { e.preventDefault(); goTo(cur - 1); } });
  track.addEventListener('click', (e) => { // neighbours are inert, so a click on one lands on the track: bring that one in
    if (e.target !== track) return;
    const k = slides.findIndex((s) => { const r = s.getBoundingClientRect(); return e.clientX >= r.left && e.clientX <= r.right; });
    if (k >= 0 && k !== cur) goTo(k);
  });
  { // drag with a mouse (touch and trackpads scroll natively)
    let x0 = 0, s0 = 0, drag = false, moved = false;
    track.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'mouse' || e.button !== 0 || e.target.closest('input,button,select,a,.ctl')) return; x0 = e.clientX; s0 = track.scrollLeft; drag = true; moved = false; });
    addEventListener('pointermove', (e) => { if (!drag) return; const dx = e.clientX - x0; if (!moved && Math.abs(dx) > 5) { moved = true; track.classList.add('drag'); } if (moved) track.scrollLeft = s0 - dx; });
    addEventListener('pointerup', (e) => { if (!drag) return; drag = false; if (!moved) return; track.classList.remove('drag'); const dx = e.clientX - x0; const i = nearest(); goTo(Math.abs(dx) > 60 && i === cur ? cur + (dx < 0 ? 1 : -1) : i); track.addEventListener('click', (ev) => ev.stopPropagation(), { capture: true, once: true }); });
  }
  setCur(0);
  // full screen: the whole carousel, so its bar, arrows, keys and swipes still move between demos.
  // The browser's own full screen where it has one for elements, else the carousel fills the window.
  const car = $('#demos'), fsBtns = [...document.querySelectorAll('.slide .fs')];
  const refresh = () => dispatchEvent(new Event('resize'));
  const mark = (on) => fsBtns.forEach((b) => { b.setAttribute('aria-pressed', String(on)); b.setAttribute('aria-label', on ? 'Leave full screen' : 'Full screen'); });
  function relayout() { hold = now() + 500; const k = cur; jump(k); requestAnimationFrame(() => { jump(k); refresh(); }); }
  function leave() {
    if (!full) return;
    full = false; car.classList.remove('full'); document.body.classList.remove('fs-lock'); mark(false);
    relayout(); fsBtns[cur].focus({ preventScroll: true });
  }
  function enter() {
    full = true; car.classList.add('full'); document.body.classList.add('fs-lock'); mark(true);
    if (car.requestFullscreen && document.fullscreenEnabled) car.requestFullscreen().catch(() => {});
    relayout(); fsBtns[cur].focus({ preventScroll: true });
  }
  fsBtns.forEach((b) => b.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!full) enter();
    else if (document.fullscreenElement) document.exitFullscreen().catch(leave);
    else leave();
  }));
  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) leave(); else relayout(); });
  addEventListener('keydown', (e) => {
    if (!full) return;
    if (e.key === 'Escape' && !document.fullscreenElement) { leave(); return; }
    if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && !e.target.closest('input,select,textarea') && e.target !== track) { e.preventDefault(); goTo(cur + (e.key === 'ArrowRight' ? 1 : -1)); }
  });
  // draw each demo when it first comes near the screen, and again on resize
  const io = new IntersectionObserver((es) => es.forEach((e) => { const dm = demos.find((x) => x.cv === e.target); if (e.isIntersecting && !dm.shown) { dm.shown = true; dm.dirty = false; dm.draw(); } }), { rootMargin: '200px' });
  demos.forEach((dm) => io.observe(dm.cv));
  let rz = 0; addEventListener('resize', () => { hold = now() + 400; clearTimeout(rz); rz = setTimeout(() => { demos.forEach((dm) => { if (dm.shown) dm.draw(); }); if (slides[cur]) jump(cur); }, 120); });
  // the rail: light up the section in view, and keep it in step while jumping
  { const links = [...document.querySelectorAll('.rail a')], secs = links.map((a) => document.getElementById(a.dataset.sec)).filter(Boolean);
    const mark = (id) => links.forEach((a) => a.setAttribute('aria-current', String(a.dataset.sec === id)));
    const pick = () => { const y = innerHeight * 0.4; let id = secs[0].id; secs.forEach((s) => { if (s.getBoundingClientRect().top <= y) id = s.id; }); mark(id); };
    let raf = 0; addEventListener('scroll', () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; pick(); }); }, { passive: true });
    pick(); }


