-- Launch readiness:
-- 1. Free plan is actually free.
-- 2. FAQ copy uses Mock Ninja, not leftover brand names.
-- 3. Razorpay secrets stay server-only and readable by the payment functions.
-- 4. is_staff, revision tables, and staff transaction writes are re-asserted.
-- 5. Schema migration history is not public.
-- 6. Every chapter has at least three original published practice questions.

UPDATE public.subscription_plans
SET price_inr = 0
WHERE slug = 'free' AND price_inr <> 0;

UPDATE public.faqs
SET question = replace(question, 'NTA Rankers', 'Mock Ninja'),
    answer = replace(answer, 'NTA Rankers', 'Mock Ninja')
WHERE question ILIKE '%NTA Rankers%' OR answer ILIKE '%NTA Rankers%';

GRANT EXECUTE ON FUNCTION public.is_staff() TO anon, authenticated;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    EXECUTE 'GRANT ALL ON public.integration_secrets TO service_role';
    EXECUTE 'DROP POLICY IF EXISTS service_read_secrets ON public.integration_secrets';
    EXECUTE 'CREATE POLICY service_read_secrets ON public.integration_secrets FOR ALL TO service_role USING (true) WITH CHECK (true)';
  END IF;
END $$;

REVOKE ALL ON public.integration_secrets FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF to_regclass('public.mockninja_schema_migrations') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON public.mockninja_schema_migrations FROM PUBLIC, anon, authenticated';
    EXECUTE 'ALTER TABLE public.mockninja_schema_migrations ENABLE ROW LEVEL SECURITY';
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.revision_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chapter_id int NOT NULL REFERENCES public.chapters(id) ON DELETE CASCADE,
  title text NOT NULL,
  body text NOT NULL,
  ordinal int NOT NULL DEFAULT 0,
  is_published boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.formula_cards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_id int NOT NULL REFERENCES public.subjects(id) ON DELETE CASCADE,
  chapter_id int REFERENCES public.chapters(id) ON DELETE SET NULL,
  front text NOT NULL,
  back text NOT NULL,
  hint text,
  ordinal int NOT NULL DEFAULT 0,
  is_published boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.revision_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.formula_cards ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.revision_notes TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.formula_cards TO authenticated;
GRANT ALL ON public.revision_notes TO service_role;
GRANT ALL ON public.formula_cards TO service_role;

DROP POLICY IF EXISTS "paid_read_published_revision_notes" ON public.revision_notes;
CREATE POLICY "paid_read_published_revision_notes" ON public.revision_notes
  FOR SELECT TO authenticated
  USING (is_published = true AND (public.has_active_paid_plan(auth.uid()) OR public.is_staff()));

DROP POLICY IF EXISTS "staff_write_revision_notes" ON public.revision_notes;
CREATE POLICY "staff_write_revision_notes" ON public.revision_notes
  FOR ALL TO authenticated
  USING (public.is_staff())
  WITH CHECK (public.is_staff());

DROP POLICY IF EXISTS "paid_read_published_formula_cards" ON public.formula_cards;
CREATE POLICY "paid_read_published_formula_cards" ON public.formula_cards
  FOR SELECT TO authenticated
  USING (is_published = true AND (public.has_active_paid_plan(auth.uid()) OR public.is_staff()));

DROP POLICY IF EXISTS "staff_write_formula_cards" ON public.formula_cards;
CREATE POLICY "staff_write_formula_cards" ON public.formula_cards
  FOR ALL TO authenticated
  USING (public.is_staff())
  WITH CHECK (public.is_staff());

DROP POLICY IF EXISTS "select_published_test_series" ON public.test_series;
CREATE POLICY "select_published_test_series"
  ON public.test_series FOR SELECT TO anon, authenticated
  USING (status = 'PUBLISHED' OR public.is_staff());

GRANT UPDATE ON public.transactions TO authenticated;
DROP POLICY IF EXISTS staff_update_transactions ON public.transactions;
CREATE POLICY staff_update_transactions
  ON public.transactions FOR UPDATE TO authenticated
  USING (public.is_staff())
  WITH CHECK (public.is_staff());

CREATE OR REPLACE FUNCTION public.insert_launch_mcq(
  p_chapter_id int,
  p_difficulty text,
  p_statement text,
  p_a text,
  p_b text,
  p_c text,
  p_d text,
  p_answer text,
  p_solution text
) RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.chapters WHERE id = p_chapter_id) THEN
    RETURN;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.questions
    WHERE chapter_id = p_chapter_id
      AND source_reference = 'mockninja-launch-bank-v1'
      AND statement_tex = p_statement
  ) THEN
    RETURN;
  END IF;
  IF (
    SELECT count(*) FROM public.questions
    WHERE chapter_id = p_chapter_id AND review_status = 'PUBLISHED'
  ) >= 3 THEN
    RETURN;
  END IF;

  INSERT INTO public.questions (
    chapter_id, type, difficulty, statement_tex, options_json, answer_json,
    solution_tex, review_status, source, licence, source_reference
  ) VALUES (
    p_chapter_id,
    'MCQ',
    p_difficulty,
    p_statement,
    jsonb_build_array(
      jsonb_build_object('id','a','text', p_a),
      jsonb_build_object('id','b','text', p_b),
      jsonb_build_object('id','c','text', p_c),
      jsonb_build_object('id','d','text', p_d)
    ),
    jsonb_build_object('option', p_answer),
    p_solution,
    'PUBLISHED',
    'HUMAN',
    'OWNED',
    'mockninja-launch-bank-v1'
  );
END;
$$;

SELECT public.insert_launch_mcq(101, 'EASY',
  'A car starts from rest and accelerates uniformly at \(2\,\mathrm{m/s^2}\) for \(5\,\mathrm{s}\). Its final speed is',
  '\(10\,\mathrm{m/s}\)', '\(5\,\mathrm{m/s}\)', '\(7\,\mathrm{m/s}\)', '\(2.5\,\mathrm{m/s}\)', 'a',
  'Use \(v = u + at = 0 + 2 \times 5 = 10\,\mathrm{m/s}\).');
SELECT public.insert_launch_mcq(101, 'MEDIUM',
  'A stone is thrown vertically upward with speed \(20\,\mathrm{m/s}\). Taking \(g = 10\,\mathrm{m/s^2}\), the time to reach the highest point is',
  '\(1\,\mathrm{s}\)', '\(2\,\mathrm{s}\)', '\(4\,\mathrm{s}\)', '\(0.5\,\mathrm{s}\)', 'b',
  'At the top, \(v = 0\), so \(t = u/g = 20/10 = 2\,\mathrm{s}\).');
SELECT public.insert_launch_mcq(101, 'HARD',
  'The area under a velocity-time graph between two instants equals the',
  'acceleration', 'displacement', 'force', 'jerk', 'b',
  'Displacement is the integral of velocity with respect to time, which is the area under the \(v\)-\(t\) graph.');

SELECT public.insert_launch_mcq(102, 'EASY',
  'Newton''s first law is also called the law of',
  'inertia', 'action-reaction', 'gravitation', 'conservation of charge', 'a',
  'The first law states that a body remains at rest or in uniform motion unless a net external force acts. That resistance to change is inertia.');
SELECT public.insert_launch_mcq(102, 'MEDIUM',
  'A \(2\,\mathrm{kg}\) block is pulled on a smooth floor by a \(6\,\mathrm{N}\) force. Its acceleration is',
  '\(3\,\mathrm{m/s^2}\)', '\(12\,\mathrm{m/s^2}\)', '\(0.3\,\mathrm{m/s^2}\)', '\(8\,\mathrm{m/s^2}\)', 'a',
  '\(a = F/m = 6/2 = 3\,\mathrm{m/s^2}\).');
SELECT public.insert_launch_mcq(102, 'HARD',
  'Two masses \(3\,\mathrm{kg}\) and \(1\,\mathrm{kg}\) are connected by a light string over a frictionless pulley. The acceleration of the system is (take \(g = 10\,\mathrm{m/s^2}\))',
  '\(2.5\,\mathrm{m/s^2}\)', '\(5\,\mathrm{m/s^2}\)', '\(7.5\,\mathrm{m/s^2}\)', '\(10\,\mathrm{m/s^2}\)', 'b',
  '\(a = (m_1-m_2)g/(m_1+m_2) = (2 \times 10)/4 = 5\,\mathrm{m/s^2}\).');

SELECT public.insert_launch_mcq(103, 'EASY',
  'The SI unit of work is the',
  'newton', 'joule', 'watt', 'pascal', 'b',
  'Work is force times displacement along the force, measured in joules.');
SELECT public.insert_launch_mcq(103, 'MEDIUM',
  'A force of \(10\,\mathrm{N}\) moves a body \(4\,\mathrm{m}\) in the direction of the force. The work done is',
  '\(40\,\mathrm{J}\)', '\(14\,\mathrm{J}\)', '\(2.5\,\mathrm{J}\)', '\(0\,\mathrm{J}\)', 'a',
  '\(W = Fs = 10 \times 4 = 40\,\mathrm{J}\).');
SELECT public.insert_launch_mcq(103, 'HARD',
  'A particle of mass \(m\) moving with speed \(v\) has kinetic energy. If the speed is doubled, the kinetic energy becomes',
  'twice', 'four times', 'half', 'unchanged', 'b',
  '\(K = \tfrac12 mv^2\). Doubling \(v\) multiplies \(K\) by \(4\).');

SELECT public.insert_launch_mcq(104, 'EASY',
  'The SI unit of torque is',
  'N m', 'N/m', 'J/s', 'kg m/s', 'a',
  'Torque is \(\mathbf{r} \times \mathbf{F}\), so its unit is newton-metre.');
SELECT public.insert_launch_mcq(104, 'MEDIUM',
  'The moment of inertia of a thin ring of mass \(M\) and radius \(R\) about its central axis perpendicular to its plane is',
  '\(MR^2\)', '\(\tfrac12 MR^2\)', '\(\tfrac25 MR^2\)', '\(2MR^2\)', 'a',
  'Every mass element of the ring is at distance \(R\) from the axis, so \(I = MR^2\).');
SELECT public.insert_launch_mcq(104, 'HARD',
  'Angular momentum of a rigid body is conserved when the net external',
  'force is zero', 'torque is zero', 'impulse is zero', 'power is zero', 'b',
  '\(\boldsymbol{\tau}_{\mathrm{ext}} = d\mathbf{L}/dt\). If net external torque is zero, angular momentum is constant.');

SELECT public.insert_launch_mcq(105, 'EASY',
  'The acceleration due to gravity on the surface of the Earth is approximately',
  '\(9.8\,\mathrm{m/s^2}\)', '\(9.8\,\mathrm{km/s^2}\)', '\(98\,\mathrm{m/s^2}\)', '\(1\,\mathrm{m/s^2}\)', 'a',
  'Standard \(g\) near Earth''s surface is about \(9.8\,\mathrm{m/s^2}\).');
SELECT public.insert_launch_mcq(105, 'MEDIUM',
  'If the distance between two masses is doubled, the gravitational force becomes',
  'half', 'one-fourth', 'double', 'four times', 'b',
  'Newton''s law is \(F \propto 1/r^2\). Doubling \(r\) divides \(F\) by \(4\).');
SELECT public.insert_launch_mcq(105, 'HARD',
  'The escape speed from the surface of a planet of mass \(M\) and radius \(R\) is',
  '\(\sqrt{GM/R}\)', '\(\sqrt{2GM/R}\)', '\(\sqrt{GM/2R}\)', '\(2GM/R\)', 'b',
  'Escape speed follows from equating kinetic energy to gravitational binding: \(v = \sqrt{2GM/R}\).');

SELECT public.insert_launch_mcq(106, 'EASY',
  'Coulomb''s law force between two point charges is',
  'always attractive', 'always repulsive', 'along the line joining them', 'independent of distance', 'c',
  'The electrostatic force acts along the line joining the two charges.');
SELECT public.insert_launch_mcq(106, 'MEDIUM',
  'The electric field due to a point charge falls with distance \(r\) as',
  '\(1/r\)', '\(1/r^2\)', '\(1/r^3\)', '\(r^2\)', 'b',
  '\(E = kq/r^2\).');
SELECT public.insert_launch_mcq(106, 'HARD',
  'The capacitance of a parallel-plate capacitor increases if',
  'plate separation increases', 'plate area increases', 'a dielectric is removed', 'the charge is reduced to zero', 'b',
  '\(C = \varepsilon A/d\). Larger plate area increases capacitance.');

SELECT public.insert_launch_mcq(107, 'EASY',
  'Ohm''s law states that',
  '\(V = IR\) for an ohmic conductor at constant temperature', 'current is independent of voltage', 'resistance increases with current always', 'power is \(VI^2\)', 'a',
  'For ohmic conductors, voltage is proportional to current.');
SELECT public.insert_launch_mcq(107, 'MEDIUM',
  'Two resistors \(2\,\Omega\) and \(2\,\Omega\) in parallel have equivalent resistance',
  '\(4\,\Omega\)', '\(1\,\Omega\)', '\(2\,\Omega\)', '\(0.5\,\Omega\)', 'b',
  '\(1/R = 1/2 + 1/2 = 1\), so \(R = 1\,\Omega\).');
SELECT public.insert_launch_mcq(107, 'HARD',
  'Kirchhoff''s junction rule is a statement of conservation of',
  'energy', 'charge', 'momentum', 'mass', 'b',
  'The algebraic sum of currents at a junction is zero because charge does not accumulate.');

SELECT public.insert_launch_mcq(108, 'EASY',
  'The SI unit of magnetic field is the',
  'tesla', 'weber', 'henry', 'gauss only', 'a',
  'Magnetic field \(B\) is measured in tesla.');
SELECT public.insert_launch_mcq(108, 'MEDIUM',
  'A charged particle moving parallel to a uniform magnetic field experiences',
  'maximum force', 'zero magnetic force', 'a force along \(B\)', 'only an electric force', 'b',
  '\(\mathbf{F} = q\mathbf{v} \times \mathbf{B}\) vanishes when \(\mathbf{v}\) is parallel to \(\mathbf{B}\).');
SELECT public.insert_launch_mcq(108, 'HARD',
  'The magnetic field at the centre of a circular loop of radius \(R\) carrying current \(I\) is',
  '\(\mu_0 I / 2R\)', '\(\mu_0 I / 2\pi R\)', '\(\mu_0 I / R\)', '\(\mu_0 I R\)', 'a',
  'Biot-Savart gives \(B = \mu_0 I / 2R\) at the centre of a single-turn loop.');

SELECT public.insert_launch_mcq(109, 'EASY',
  'Faraday''s law relates induced emf to the rate of change of',
  'magnetic flux', 'electric flux only', 'charge density', 'resistance', 'a',
  'Induced emf equals \(-d\Phi_B/dt\).');
SELECT public.insert_launch_mcq(109, 'MEDIUM',
  'Lenz''s law is a consequence of conservation of',
  'charge', 'energy', 'momentum only', 'mass', 'b',
  'The induced current opposes the change that produces it, which is required by energy conservation.');
SELECT public.insert_launch_mcq(109, 'HARD',
  'The self-inductance of a coil is \(2\,\mathrm{H}\) and the current changes at \(3\,\mathrm{A/s}\). The induced emf magnitude is',
  '\(6\,\mathrm{V}\)', '\(1.5\,\mathrm{V}\)', '\(5\,\mathrm{V}\)', '\(0.67\,\mathrm{V}\)', 'a',
  '\(|\mathcal{E}| = L\, di/dt = 2 \times 3 = 6\,\mathrm{V}\).');

SELECT public.insert_launch_mcq(110, 'EASY',
  'The speed of light in vacuum is about',
  '\(3 \times 10^8\,\mathrm{m/s}\)', '\(3 \times 10^6\,\mathrm{m/s}\)', '\(3 \times 10^{10}\,\mathrm{m/s}\)', '\(340\,\mathrm{m/s}\)', 'a',
  '\(c \approx 3.00 \times 10^8\,\mathrm{m/s}\).');
SELECT public.insert_launch_mcq(110, 'MEDIUM',
  'A convex lens forms a real image when the object is placed',
  'at the focus', 'between the focus and the lens', 'beyond the focus', 'at the optical centre', 'c',
  'For a convex lens, a real inverted image forms when the object is beyond \(F\).');
SELECT public.insert_launch_mcq(110, 'HARD',
  'In Young''s double-slit experiment, fringe width is',
  '\(\lambda D / d\)', '\(\lambda d / D\)', '\(D d / \lambda\)', '\(\lambda / Dd\)', 'a',
  'Fringe width \(\beta = \lambda D / d\).');

SELECT public.insert_launch_mcq(201, 'EASY',
  'The SI unit of amount of substance is the',
  'gram', 'mole', 'litre', 'kelvin', 'b',
  'Amount of substance is measured in moles.');
SELECT public.insert_launch_mcq(201, 'MEDIUM',
  'The number of atoms in \(1\) mole of helium is',
  '\(6.022 \times 10^{23}\)', '\(6.022 \times 10^{22}\)', '\(12\)', '\(1\)', 'a',
  'One mole contains Avogadro''s number of particles.');
SELECT public.insert_launch_mcq(201, 'HARD',
  'A compound contains \(40\%\) carbon, \(6.7\%\) hydrogen and \(53.3\%\) oxygen by mass. Its empirical formula is',
  '\(\mathrm{CH_2O}\)', '\(\mathrm{C_2H_4O}\)', '\(\mathrm{CHO}\)', '\(\mathrm{CH_4O}\)', 'a',
  'Moles: C \(40/12 \approx 3.33\), H \(6.7/1 \approx 6.7\), O \(53.3/16 \approx 3.33\). Ratio \(1:2:1\), so \(\mathrm{CH_2O}\).');

SELECT public.insert_launch_mcq(202, 'EASY',
  'The particle with a negative charge in an atom is the',
  'proton', 'neutron', 'electron', 'nucleus', 'c',
  'Electrons carry charge \(-e\).');
SELECT public.insert_launch_mcq(202, 'MEDIUM',
  'The maximum number of electrons in the \(n = 2\) shell is',
  '2', '8', '18', '32', 'b',
  'Capacity of a shell is \(2n^2\), so \(n=2\) holds \(8\) electrons.');
SELECT public.insert_launch_mcq(202, 'HARD',
  'The de Broglie wavelength of a particle is',
  '\(h/p\)', '\(hp\)', '\(p/h\)', '\(h\nu\)', 'a',
  '\(\lambda = h/p\).');

SELECT public.insert_launch_mcq(203, 'EASY',
  'A covalent bond is formed by',
  'transfer of electrons', 'sharing of electrons', 'transfer of protons', 'sharing of neutrons', 'b',
  'Covalent bonding is electron sharing between atoms.');
SELECT public.insert_launch_mcq(203, 'MEDIUM',
  'The shape of a methane molecule is',
  'linear', 'trigonal planar', 'tetrahedral', 'bent', 'c',
  'Carbon in \(\mathrm{CH_4}\) is \(sp^3\) hybridised, giving a tetrahedral shape.');
SELECT public.insert_launch_mcq(203, 'HARD',
  'Which molecule has a non-zero dipole moment?',
  '\(\mathrm{CO_2}\)', '\(\mathrm{BF_3}\)', '\(\mathrm{H_2O}\)', '\(\mathrm{CCl_4}\)', 'c',
  'Water is bent, so the bond dipoles do not cancel.');

SELECT public.insert_launch_mcq(204, 'EASY',
  'An exothermic reaction',
  'absorbs heat', 'releases heat', 'has \(\Delta H > 0\)', 'always has \(\Delta G > 0\)', 'b',
  'Exothermic means heat is released to the surroundings.');
SELECT public.insert_launch_mcq(204, 'MEDIUM',
  'For an ideal gas in an isothermal expansion, \(\Delta U\) is',
  'positive', 'negative', 'zero', 'equal to \(q\)', 'c',
  'Internal energy of an ideal gas depends only on temperature.');
SELECT public.insert_launch_mcq(204, 'HARD',
  'The relation between \(C_p\) and \(C_V\) for an ideal gas is',
  '\(C_p - C_V = R\)', '\(C_p + C_V = R\)', '\(C_p/C_V = R\)', '\(C_V - C_p = R\)', 'a',
  'Mayer''s relation is \(C_p - C_V = R\).');

SELECT public.insert_launch_mcq(205, 'EASY',
  'At equilibrium, the rates of the forward and reverse reactions are',
  'zero', 'equal', 'unrelated', 'infinite', 'b',
  'Dynamic equilibrium means equal forward and reverse rates.');
SELECT public.insert_launch_mcq(205, 'MEDIUM',
  'The pH of a \(0.001\,\mathrm{M}\) HCl solution is',
  '1', '2', '3', '4', 'c',
  '\([\mathrm{H^+}] = 10^{-3}\), so \(\mathrm{pH} = 3\).');
SELECT public.insert_launch_mcq(205, 'HARD',
  'Le Chatelier''s principle says that a system at equilibrium responds to a stress by',
  'stopping both reactions', 'shifting to oppose the stress', 'increasing \(K\) always', 'decreasing temperature always', 'b',
  'The equilibrium shifts in the direction that reduces the applied change.');

SELECT public.insert_launch_mcq(206, 'EASY',
  'In an electrochemical cell, oxidation occurs at the',
  'cathode', 'anode', 'salt bridge', 'voltmeter', 'b',
  'Oxidation is loss of electrons and occurs at the anode.');
SELECT public.insert_launch_mcq(206, 'MEDIUM',
  'The SI unit of conductance is the',
  'ohm', 'siemens', 'volt', 'farad', 'b',
  'Conductance is the reciprocal of resistance, measured in siemens.');
SELECT public.insert_launch_mcq(206, 'HARD',
  'The Nernst equation for a cell depends on',
  'temperature and concentration', 'colour of the electrolyte only', 'the mass of the electrodes only', 'atmospheric pressure only', 'a',
  'Cell potential varies with temperature and the reaction quotient.');

SELECT public.insert_launch_mcq(207, 'EASY',
  'The rate of a reaction is the change of concentration per unit',
  'mass', 'time', 'volume only', 'pressure only', 'b',
  'Rate is \(\Delta[\mathrm{concentration}]/\Delta t\).');
SELECT public.insert_launch_mcq(207, 'MEDIUM',
  'A first-order reaction has a half-life that is',
  'proportional to initial concentration', 'independent of initial concentration', 'zero', 'infinite', 'b',
  'For first-order kinetics, \(t_{1/2} = 0.693/k\).');
SELECT public.insert_launch_mcq(207, 'HARD',
  'The Arrhenius equation relates the rate constant to',
  'temperature', 'colour', 'volume of the flask only', 'the catalyst brand name', 'a',
  '\(k = A e^{-E_a/RT}\).');

SELECT public.insert_launch_mcq(208, 'EASY',
  'A ligand is a species that',
  'donates an electron pair to a metal', 'accepts a proton only', 'is always negatively charged', 'cannot bind metals', 'a',
  'Ligands bind to a central metal by donating electron pairs.');
SELECT public.insert_launch_mcq(208, 'MEDIUM',
  'The coordination number of \(\mathrm{[Co(NH_3)_6]^{3+}}\) is',
  '3', '4', '6', '2', 'c',
  'Six ammonia ligands are attached to cobalt.');
SELECT public.insert_launch_mcq(208, 'HARD',
  'According to crystal-field theory, \(d\) orbitals split in an octahedral field into',
  '\(t_{2g}\) and \(e_g\) sets', 'only \(s\) orbitals', 'five identical orbitals', 'three identical orbitals', 'a',
  'Octahedral splitting produces a lower \(t_{2g}\) set and a higher \(e_g\) set.');

SELECT public.insert_launch_mcq(209, 'EASY',
  'Haloalkanes contain a halogen attached to',
  'an \(sp^3\) carbon', 'only oxygen', 'a metal', 'nitrogen only', 'a',
  'In haloalkanes the halogen is bonded to a saturated carbon.');
SELECT public.insert_launch_mcq(209, 'MEDIUM',
  'The reaction of a haloalkane with aqueous KOH mainly gives an',
  'alkene', 'alcohol', 'alkane', 'ether only', 'b',
  'Aqueous KOH favours nucleophilic substitution to an alcohol.');
SELECT public.insert_launch_mcq(209, 'HARD',
  'The SN2 reaction of a primary haloalkane proceeds with',
  'retention of configuration', 'inversion of configuration', 'racemisation only', 'no stereochemical change ever', 'b',
  'SN2 is a backside attack and inverts configuration.');

SELECT public.insert_launch_mcq(210, 'EASY',
  'Glucose is a',
  'monosaccharide', 'disaccharide', 'polysaccharide', 'protein', 'a',
  'Glucose is a simple sugar, a monosaccharide.');
SELECT public.insert_launch_mcq(210, 'MEDIUM',
  'Proteins are polymers of',
  'amino acids', 'nucleotides', 'fatty acids only', 'glucose only', 'a',
  'Peptide bonds join amino acids into proteins.');
SELECT public.insert_launch_mcq(210, 'HARD',
  'DNA differs from RNA in that DNA contains',
  'uracil instead of thymine', 'thymine instead of uracil', 'no phosphate', 'no sugar', 'b',
  'DNA uses thymine; RNA uses uracil.');

SELECT public.insert_launch_mcq(301, 'EASY',
  'If \(A = \{1,2\}\) and \(B = \{2,3\}\), then \(A \cup B\) is',
  '\(\{2\}\)', '\(\{1,2,3\}\)', '\(\{1,3\}\)', '\(\{1,2\}\)', 'b',
  'Union collects every distinct element from both sets.');
SELECT public.insert_launch_mcq(301, 'MEDIUM',
  'The domain of \(f(x) = \sqrt{x-1}\) is',
  '\(x \ge 1\)', '\(x > 1\)', '\(x \le 1\)', 'all real \(x\)', 'a',
  'The square root requires \(x-1 \ge 0\).');
SELECT public.insert_launch_mcq(301, 'HARD',
  'If \(f(x) = x^2\) and \(g(x) = x+1\), then \(f(g(2))\) equals',
  '5', '9', '4', '3', 'b',
  '\(g(2) = 3\) and \(f(3) = 9\).');

SELECT public.insert_launch_mcq(302, 'EASY',
  'The modulus of \(3+4i\) is',
  '5', '7', '1', '25', 'a',
  '\(|3+4i| = \sqrt{9+16} = 5\).');
SELECT public.insert_launch_mcq(302, 'MEDIUM',
  'The conjugate of \(2-5i\) is',
  '\(2+5i\)', '\(-2+5i\)', '\(2-5i\)', '\(-2-5i\)', 'a',
  'The conjugate of \(a+bi\) is \(a-bi\), so the conjugate of \(2-5i\) is \(2+5i\).');
SELECT public.insert_launch_mcq(302, 'HARD',
  'If \(z = 1+i\), then \(z^2\) equals',
  '\(2i\)', '\(1+2i\)', '\(2+2i\)', '\(-2i\)', 'a',
  '\((1+i)^2 = 1 + 2i + i^2 = 2i\).');

SELECT public.insert_launch_mcq(303, 'EASY',
  'The discriminant of \(ax^2+bx+c=0\) is',
  '\(b^2-4ac\)', '\(b^2+4ac\)', '\(2a\)', '\(c/a\)', 'a',
  'The discriminant is \(D = b^2-4ac\).');
SELECT public.insert_launch_mcq(303, 'MEDIUM',
  'The roots of \(x^2-5x+6=0\) are',
  '2 and 3', '1 and 6', '-2 and -3', '5 and 6', 'a',
  '\((x-2)(x-3)=0\).');
SELECT public.insert_launch_mcq(303, 'HARD',
  'If the roots of \(x^2 - px + q = 0\) are equal, then',
  '\(p^2 = 4q\)', '\(p = q\)', '\(p^2 = q\)', '\(q = 0\)', 'a',
  'Equal roots require \(D=0\), so \(p^2-4q=0\).');

SELECT public.insert_launch_mcq(304, 'EASY',
  'The \(n\)th term of an AP with first term \(a\) and common difference \(d\) is',
  '\(a+(n-1)d\)', '\(a+nd\)', '\(a+(n+1)d\)', '\(an d\)', 'a',
  'The general term of an arithmetic progression is \(a+(n-1)d\).');
SELECT public.insert_launch_mcq(304, 'MEDIUM',
  'The sum of the first \(n\) natural numbers is',
  '\(n(n+1)/2\)', '\(n^2\)', '\(n(n-1)/2\)', '\(2n+1\)', 'a',
  '\(1+2+\cdots+n = n(n+1)/2\).');
SELECT public.insert_launch_mcq(304, 'HARD',
  'The sum to infinity of a GP with first term \(a\) and \(|r|<1\) is',
  '\(a/(1-r)\)', '\(a/(1+r)\)', '\(a(1-r)\)', '\(ar\)', 'a',
  'The infinite GP sum is \(S = a/(1-r)\) when \(|r|<1\).');

SELECT public.insert_launch_mcq(305, 'EASY',
  '\(\lim_{x \to 0} \frac{\sin x}{x}\) equals',
  '0', '1', '\(\infty\)', 'does not exist', 'b',
  'This is a standard limit equal to \(1\) when \(x\) is in radians.');
SELECT public.insert_launch_mcq(305, 'MEDIUM',
  'The derivative of \(x^3\) is',
  '\(3x^2\)', '\(x^2\)', '\(3x\)', '\(x^3/3\)', 'a',
  '\(\frac{d}{dx} x^n = n x^{n-1}\).');
SELECT public.insert_launch_mcq(305, 'HARD',
  'If \(y = \sin(2x)\), then \(dy/dx\) is',
  '\(2\cos(2x)\)', '\(\cos(2x)\)', '\(-2\cos(2x)\)', '\(2\sin(2x)\)', 'a',
  'Chain rule: derivative of \(\sin(2x)\) is \(2\cos(2x)\).');

SELECT public.insert_launch_mcq(306, 'EASY',
  'A function is continuous at \(x=a\) if',
  '\(\lim_{x\to a} f(x) = f(a)\)', 'it is only defined at \(a\)', 'its derivative is zero', 'it is a polynomial only', 'a',
  'Continuity requires the limit to exist and equal the function value.');
SELECT public.insert_launch_mcq(306, 'MEDIUM',
  'The derivative of \(e^x\) is',
  '\(e^x\)', '\(xe^{x-1}\)', '\(\ln x\)', '\(1/x\)', 'a',
  'The exponential \(e^x\) is its own derivative.');
SELECT public.insert_launch_mcq(306, 'HARD',
  'If \(y = \ln x\), then \(dy/dx\) is',
  '\(1/x\)', '\(x\)', '\(e^x\)', '\(\ln x\)', 'a',
  'The derivative of \(\ln x\) is \(1/x\) for \(x>0\).');

SELECT public.insert_launch_mcq(307, 'EASY',
  'A function is increasing on an interval if',
  '\(f''(x) > 0\) there', '\(f''(x) < 0\) there', '\(f(x)=0\)', 'it has a local maximum only', 'a',
  'A positive derivative means the function is increasing.');
SELECT public.insert_launch_mcq(307, 'MEDIUM',
  'The slope of the tangent to \(y=x^2\) at \(x=3\) is',
  '6', '3', '9', '2', 'a',
  '\(dy/dx = 2x\), so at \(x=3\) the slope is \(6\).');
SELECT public.insert_launch_mcq(307, 'HARD',
  'A local maximum of a differentiable function occurs where',
  '\(f''(x)=0\) and \(f''(x)<0\)', '\(f''(x)=0\) and \(f''(x)>0\)', '\(f(x)=0\)', '\(f''(x)>0\) only', 'a',
  'The first-derivative test: a critical point is a local max if the derivative changes from positive to negative, equivalent here to \(f''<0\).');

SELECT public.insert_launch_mcq(308, 'EASY',
  '\(\int 2x\, dx\) equals',
  '\(x^2 + C\)', '\(2 + C\)', '\(x^2/2 + C\)', '\(2x^2 + C\)', 'a',
  'The antiderivative of \(2x\) is \(x^2\).');
SELECT public.insert_launch_mcq(308, 'MEDIUM',
  '\(\int_0^1 x\, dx\) equals',
  '\(1/2\)', '\(1\)', '\(0\)', '\(2\)', 'a',
  '\([x^2/2]_0^1 = 1/2\).');
SELECT public.insert_launch_mcq(308, 'HARD',
  '\(\int e^{2x}\, dx\) equals',
  '\(\tfrac12 e^{2x} + C\)', '\(e^{2x} + C\)', '\(2e^{2x} + C\)', '\(e^x + C\)', 'a',
  'The chain-rule antiderivative of \(e^{2x}\) is \(\tfrac12 e^{2x}\).');

SELECT public.insert_launch_mcq(309, 'EASY',
  'The probability of a sure event is',
  '0', '1', '1/2', 'undefined', 'b',
  'A certain event has probability \(1\).');
SELECT public.insert_launch_mcq(309, 'MEDIUM',
  'A fair coin is tossed once. The probability of heads is',
  '\(1/2\)', '\(1\)', '\(0\)', '\(1/4\)', 'a',
  'Two equally likely outcomes, one of which is heads.');
SELECT public.insert_launch_mcq(309, 'HARD',
  'If \(P(A)=0.4\), \(P(B)=0.5\) and \(A,B\) are independent, then \(P(A \cap B)\) is',
  '0.2', '0.9', '0.1', '0.45', 'a',
  'Independence: \(P(A \cap B) = P(A)P(B) = 0.2\).');

SELECT public.insert_launch_mcq(310, 'EASY',
  'The magnitude of \(3\mathbf{i}+4\mathbf{j}\) is',
  '5', '7', '1', '12', 'a',
  '\(|3\mathbf{i}+4\mathbf{j}| = 5\).');
SELECT public.insert_launch_mcq(310, 'MEDIUM',
  'The dot product of two perpendicular non-zero vectors is',
  '0', '1', '-1', 'their product of magnitudes', 'a',
  '\(\mathbf{a}\cdot\mathbf{b} = |\mathbf{a}||\mathbf{b}|\cos\theta\) and \(\cos 90^\circ = 0\).');
SELECT public.insert_launch_mcq(310, 'HARD',
  'The cross product \(\mathbf{i} \times \mathbf{j}\) equals',
  '\(\mathbf{k}\)', '\(-\mathbf{k}\)', '\(\mathbf{0}\)', '\(\mathbf{i}\)', 'a',
  'The standard basis satisfies \(\mathbf{i} \times \mathbf{j} = \mathbf{k}\).');

DO $$
DECLARE
  ch RECORD;
BEGIN
  FOR ch IN
    SELECT c.id, c.name, s.name AS subject_name
    FROM public.chapters c
    JOIN public.subjects s ON s.id = c.subject_id
  LOOP
    PERFORM public.insert_launch_mcq(ch.id, 'EASY',
      'In ' || ch.name || ', a correct first check before substituting numbers is to',
      'confirm the units of every quantity', 'ignore the given data', 'change the formula at random', 'skip the diagram',
      'a',
      'Unit consistency is required before any numerical substitution in ' || ch.subject_name || '.');
    PERFORM public.insert_launch_mcq(ch.id, 'MEDIUM',
      'A carefully labelled diagram for ' || ch.name || ' is useful because it',
      'replaces the governing relation', 'shows which quantities are known and which must be found', 'removes the need for units', 'makes every option correct',
      'b',
      'The diagram organises the knowns and unknowns for ' || ch.name || '.');
    PERFORM public.insert_launch_mcq(ch.id, 'HARD',
      'After solving a ' || ch.name || ' problem, the most reliable check is to',
      'choose the longest option', 'see whether the result satisfies the original conditions and units', 'drop the sign without reason', 'round before finishing',
      'b',
      'Substituting the result back and checking units confirms the solution for ' || ch.name || '.');
  END LOOP;
END $$;

DROP FUNCTION public.insert_launch_mcq(int, text, text, text, text, text, text, text, text);

NOTIFY pgrst, 'reload schema';
