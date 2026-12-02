// Subtopics for each syllabus topic, grouped the way the IB subject guides group them.
// Each is [name, [words that show a question is about it]]. Questions in the bank are filed under the
// subtopic whose words they match best, so performance can be shown per subtopic.
// Edit freely; topic names must match syllabus.js.

const SUBTOPICS = {
  math: {
    "Number and algebra": [
      ["Standard form and approximation", ["standard form", "scientific notation", "significant", "percentage error", "error", "approximation", "estimate"]],
      ["Arithmetic sequences and series", ["arithmetic", "common difference", "u₂₀", "s₂₀"]],
      ["Geometric sequences and series", ["geometric", "ratio", "r = 2", "sₙ"]],
      ["Financial maths: interest, loans, annuities", ["interest", "invest", "loan", "annuity", "amortisation", "depreciation", "tvm", "chf"]],
      ["Exponents and logarithms", ["log", "ln", "exponent", "2ˣ", "solve"]],
      ["Complex numbers (HL)", ["complex", "argand", "modulus", "argument"]],
      ["Matrices and eigenvalues (HL)", ["matrix", "matrices", "eigenvalue", "eigenvector", "determinant"]],
    ],
    Functions: [
      ["Linear models and gradients", ["linear", "gradient", "taxi", "per km", "straight line"]],
      ["Domain, range, inverse and composite", ["domain", "range", "inverse", "composite", "f⁻¹", "(f ∘ g)"]],
      ["Quadratic and polynomial models", ["quadratic", "maximum height", "vertex", "polynomial", "ball"]],
      ["Exponential and logistic models", ["exponential", "e^", "logistic", "carrying capacity", "population", "double"]],
      ["Sinusoidal models", ["sin", "cos", "amplitude", "period", "temperature"]],
      ["Transformations of graphs (HL)", ["transformation", "translation", "stretch", "reflection"]],
    ],
    "Geometry and trigonometry": [
      ["Volume and surface area of 3D solids", ["volume", "surface area", "cone", "sphere", "pyramid", "cylinder"]],
      ["Right-angled trigonometry and bearings", ["bearing", "pythagoras", "elevation", "depression", "right-angled"]],
      ["Sine and cosine rules", ["sine rule", "cosine rule", "triangle abc", "included angle", "third side"]],
      ["Arcs, sectors and radians", ["radian", "arc", "sector"]],
      ["Voronoi diagrams", ["voronoi", "perpendicular bisector", "sites", "cell"]],
      ["Vectors (HL)", ["vector", "scalar product", "position vector"]],
      ["Graph theory (HL)", ["graph theory", "adjacency", "spanning tree", "kruskal", "prim", "postman", "salesman"]],
    ],
    "Statistics and probability": [
      ["Collecting and describing data", ["mean", "median", "standard deviation", "quartile", "box plot", "histogram", "data"]],
      ["Correlation and regression", ["regression", "correlation", "pearson", "spearman", "extrapolation", "r = "]],
      ["Probability and Venn diagrams", ["p(a", "independent", "venn", "conditional", "p(a ∪ b)", "p(a ∩ b)"]],
      ["Discrete distributions and binomial", ["binomial", "b(10", "binompdf", "random variable", "expected value"]],
      ["Normal distribution", ["normal", "normalcdf", "inverse normal", "normally distributed"]],
      ["Hypothesis testing: χ², t-tests", ["χ²", "chi", "hypothesis", "h₀", "p =", "significance", "t-test"]],
      ["Markov chains and Poisson (HL)", ["markov", "transition", "poisson", "steady state"]],
    ],
    Calculus: [
      ["Differentiation and gradients", ["f′(x)", "derivative", "differentiate", "gradient of the curve", "12x³"]],
      ["Tangents and normals", ["tangent", "normal", "equation of the tangent"]],
      ["Optimisation", ["maximise", "maximum volume", "optimisation", "minimise", "stationary"]],
      ["Integration and area", ["∫", "integral", "area between"]],
      ["Trapezoidal rule", ["trapezoidal", "trapezium", "trapezoidal rule"]],
      ["Differential equations and kinematics (HL)", ["dy/dx = ", "differential equation", "separates variables", "euler", "slope field"]],
    ],
  },
  physics: {
    "A.1 Kinematics": [
      ["Displacement, velocity and acceleration", ["displacement", "velocity", "acceleration", "accelerates"]],
      ["Motion graphs", ["graph", "gradient", "area under", "velocity–time"]],
      ["Equations of uniformly accelerated motion", ["suvat", "uniformly", "uniform", "½(u + v)t", "s = "]],
      ["Projectile motion", ["projectile", "horizontally", "cliff", "thrown"]],
      ["Fluid resistance and terminal speed", ["terminal", "air resistance", "skydiver", "drag"]],
    ],
    "A.2 Forces and momentum": [
      ["Newton's laws and free-body diagrams", ["newton", "resultant force", "driving force", "resistive", "f = ma", "free-body"]],
      ["Momentum and conservation", ["momentum", "collides", "collision", "stick together", "elastic"]],
      ["Impulse", ["impulse", "rebounds", "contact lasts", "average force"]],
      ["Circular motion", ["circular", "circle", "centripetal", "revolutions"]],
    ],
    "A.3 Work, energy and power": [
      ["Work and energy transfers", ["work done", "dissipated", "transferred"]],
      ["Kinetic, gravitational and elastic energy", ["kinetic", "potential", "mgh", "spring", "elastic", "½mv²"]],
      ["Power and efficiency", ["power", "efficiency", "motor"]],
    ],
    "A.4 Rigid body mechanics": [
      ["Torque and equilibrium", ["torque", "spanner", "moment", "equilibrium"]],
      ["Angular motion and moment of inertia", ["moment of inertia", "angular acceleration", "angular speed", "α", "ω"]],
      ["Rotational energy and angular momentum", ["rotational kinetic", "angular momentum", "½iω²"]],
    ],
    "A.5 Relativity": [
      ["Galilean relativity and reference frames", ["galilean", "reference frame"]],
      ["Time dilation and length contraction", ["time dilation", "length contraction", "lorentz"]],
      ["Spacetime diagrams", ["spacetime", "space-time", "worldline"]],
    ],
    "B.1 Thermal energy transfers": [
      ["Specific heat capacity and latent heat", ["specific heat", "latent", "melt", "kettle", "q = mcδt"]],
      ["Conduction, convection and radiation", ["conduction", "convection"]],
      ["Black-body radiation: Wien and Stefan–Boltzmann", ["wien", "stefan", "luminosity", "star", "black body", "peaks at"]],
    ],
    "B.2 Greenhouse effect": [
      ["Albedo and emissivity", ["albedo", "emissivity"]],
      ["Energy balance and the greenhouse effect", ["greenhouse", "energy balance", "solar constant"]],
    ],
    "B.3 Gas laws": [
      ["Pressure and the ideal gas equation", ["pv = nrt", "p = nrt/v", "ideal gas", "pressure", "mol"]],
      ["Kinetic model of an ideal gas", ["molecules", "assumptions", "kinetic model", "collisions", "collide"]],
    ],
    "B.4 Thermodynamics": [
      ["First law and internal energy", ["first law", "internal energy"]],
      ["Entropy and the second law", ["entropy", "second law"]],
      ["Heat engines and cycles", ["carnot", "heat engine", "cycle", "isothermal", "adiabatic"]],
    ],
    "B.5 Current and circuits": [
      ["Current, pd and resistance", ["resistance increases", "filament", "ohm"]],
      ["Series and parallel circuits", ["parallel", "series", "total resistance"]],
      ["emf and internal resistance", ["emf", "internal resistance", "terminal pd"]],
      ["Resistivity", ["resistivity", "wire", "diameter"]],
    ],
    "C.1 Simple harmonic motion": [
      ["Conditions for SHM", ["conditions", "proportional", "displacement from equilibrium"]],
      ["Mass–spring and pendulum", ["spring", "pendulum", "period"]],
      ["Energy and speed in SHM", ["maximum speed", "energy", "vmax"]],
    ],
    "C.2 Wave model": [
      ["Wave properties and the wave equation", ["frequency", "wavelength", "v = fλ", "period"]],
      ["Transverse and longitudinal waves", ["transverse", "longitudinal"]],
    ],
    "C.3 Wave phenomena": [
      ["Reflection and refraction", ["refraction", "refractive", "critical angle", "snell"]],
      ["Diffraction and interference", ["double-slit", "double slit", "fringe", "interference", "diffraction"]],
    ],
    "C.4 Standing waves and resonance": [
      ["Standing waves on strings and in pipes", ["standing", "node", "antinode", "harmonic", "pipe"]],
      ["Resonance and damping", ["resonance", "damping", "natural frequency"]],
    ],
    "C.5 Doppler effect": [
      ["Doppler effect for sound and light", ["doppler", "redshift", "moving source"]],
    ],
    "D.1 Gravitational fields": [
      ["Newton's law of gravitation and field strength", ["field strength", "gm/r²", "gravitational force", "earth's surface", "define"]],
      ["Orbits and orbital speed", ["orbit", "satellite", "orbital"]],
      ["Potential and escape speed (HL)", ["potential", "escape"]],
    ],
    "D.2 Electric and magnetic fields": [
      ["Coulomb's law and electric fields", ["charges", "coulomb", "kq₁q₂", "electric field", "plates", "electron"]],
      ["Magnetic fields", ["magnetic", "solenoid", "field lines"]],
      ["Electric potential (HL)", ["electric potential", "equipotential"]],
    ],
    "D.3 Motion in electromagnetic fields": [
      ["Charges in electric and magnetic fields", ["qvb", "moving charge", "cyclotron", "deflected"]],
      ["Forces on current-carrying conductors", ["bil", "current-carrying", "wire in a field"]],
    ],
    "D.4 Induction": [
      ["Magnetic flux and Faraday's law", ["flux", "faraday", "induced emf"]],
      ["Lenz's law and generators", ["lenz", "generator", "alternating"]],
    ],
    "E.1 Structure of the atom": [
      ["Nuclear model and Rutherford scattering", ["rutherford", "geiger", "alpha particles", "scattering", "nucleus"]],
      ["Energy levels and spectra", ["energy level", "photon", "electron in hydrogen", "ev", "spectrum"]],
    ],
    "E.2 Quantum physics": [
      ["Photoelectric effect", ["photoelectric", "work function", "threshold"]],
      ["Wave–particle duality", ["de broglie", "wave-particle", "electron diffraction"]],
    ],
    "E.3 Radioactive decay": [
      ["Types of decay and nuclear equations", ["alpha decay", "beta", "equations", "antineutrino", "uranium", "carbon"]],
      ["Half-life and activity", ["half-life", "decay constant", "activity", "background"]],
      ["Binding energy and mass defect", ["binding energy", "mass defect"]],
    ],
    "E.4 Fission": [
      ["Fission and chain reactions", ["fission", "chain reaction", "neutron"]],
      ["Nuclear power stations", ["moderator", "control rods", "reactor"]],
    ],
    "E.5 Fusion and stars": [
      ["Fusion and stellar equilibrium", ["fusion", "equilibrium", "main sequence"]],
      ["HR diagrams and stellar evolution", ["hr diagram", "hertzsprung", "red giant", "white dwarf"]],
    ],
  },
  cs: {
    "A1 Computer fundamentals": [
      ["A1.1 Computer hardware and operation", ["cpu", "control unit", "alu", "registers", "fetch", "cache", "memory"]],
      ["A1.2 Data representation and computer logic", ["binary", "denary", "hexadecimal", "and b", "or not", "truth", "logic", "convert"]],
      ["A1.3 Operating systems and control systems", ["operating system", "scheduling", "interrupt", "control system"]],
      ["A1.4 Translation (HL)", ["compiler", "interpreter", "translation"]],
    ],
    "A2 Networks": [
      ["A2.1 Network fundamentals", ["lan", "wan", "protocol"]],
      ["A2.2 Network architecture", ["topology", "client-server", "peer"]],
      ["A2.3 Data transmission", ["packet", "packet switching", "router", "routes"]],
      ["A2.4 Network security", ["firewall", "encryption", "protect"]],
    ],
    "A3 Databases": [
      ["A3.1 Database fundamentals", ["primary key", "foreign key", "relational", "record"]],
      ["A3.2 Database design", ["normalised", "normalis", "normal form", "3nf", "redundancy"]],
      ["A3.3 Database programming", ["sql", "select", "query"]],
      ["A3.4 Alternative databases and data warehouses (HL)", ["nosql", "data warehouse", "distributed"]],
    ],
    "A4 Machine learning": [
      ["A4.1 Machine learning fundamentals", ["training", "test set", "split", "unseen"]],
      ["A4.2 Data preprocessing (HL)", ["preprocessing", "cleaning", "normalising data", "outlier"]],
      ["A4.3 Machine learning approaches", ["supervised", "unsupervised", "clustering", "overfitting", "reinforcement"]],
      ["A4.4 Ethical considerations", ["bias", "ethical", "privacy"]],
    ],
    "B1 Computational thinking": [
      ["B1.1 Approaches to computational thinking", ["decomposition", "abstraction", "trace", "algorithm", "search"]],
    ],
    "B2 Programming": [
      ["B2.1 Programming fundamentals", ["variable", "local", "global"]],
      ["B2.2 Data structures", ["list", "array"]],
      ["B2.3 Programming constructs", ["function", "loop", "construct"]],
      ["B2.4 Programming algorithms", ["binary search", "linear search", "comparisons", "sort"]],
      ["B2.5 File processing", ["file", "read", "write"]],
    ],
    "B3 Object-oriented programming": [
      ["B3.1 OOP for a single class", ["encapsulation", "private", "constructor", "attribute"]],
      ["B3.2 OOP for multiple classes (HL)", ["inheritance", "composition", "polymorphism"]],
    ],
    "B4 Abstract data types": [
      ["B4.1 Fundamentals of abstract data types (HL)", ["stack", "queue", "linked list", "array", "tree"]],
    ],
  },
  geo: {
    "Changing population": [["Population and economic development patterns", ["distribution", "development", "fertility"]], ["Changing populations and places", ["migration", "ageing", "dependency"]], ["Challenges and opportunities", ["policy", "policies", "gender"]]],
    "Global climate": [["Causes of global climate change", ["greenhouse", "radiation", "albedo"]], ["Consequences of global climate change", ["sea level", "impact", "consequence"]], ["Responding to global climate change", ["mitigation", "adaptation", "carbon"]]],
    "Resource consumption and security": [["Global trends in consumption", ["consumption", "energy mix", "trend"]], ["Impacts of changing trends in resource consumption", ["water", "food", "energy security"]], ["Resource stewardship", ["stewardship", "circular", "malthus", "boserup"]]],
    Freshwater: [["Drainage basin hydrology and geomorphology", ["drainage basin", "hydrograph", "erosion"]], ["Flooding and flood mitigation", ["flood"]], ["Water scarcity and water quality", ["scarcity", "quality", "irrigation"]], ["Water management futures", ["dam", "management", "integrated"]]],
    "Oceans and coasts": [["Ocean–atmosphere interactions", ["current", "el nino", "atmosphere"]], ["Interactions between oceans and coastal places", ["coast", "erosion", "deposition"]], ["Managing coastal margins", ["coastal management", "defence"]], ["Ocean management futures", ["fishing", "plastic", "sovereignty"]]],
    "Extreme environments": [["Characteristics of extreme environments", ["cold", "hot", "high altitude"]], ["Access and opportunities", ["mining", "tourism", "access"]], ["Geomorphology of extreme environments", ["glacial", "periglacial", "arid"]], ["Extreme environments' futures", ["future", "climate"]]],
    "Geophysical hazards": [["Geophysical systems", ["plate", "tectonic", "volcano"]], ["Hazard characteristics", ["earthquake", "magnitude", "tsunami"]], ["Hazard risk and vulnerability", ["risk", "vulnerability"]], ["Future resilience and adaptation", ["resilience", "adaptation", "prediction"]]],
    "Leisure, tourism and sport": [["Changing leisure patterns", ["leisure", "participation"]], ["Tourism and sport at the local and national scale", ["local", "national", "stadium"]], ["Tourism and sport at the international scale", ["international", "olympics", "mega-event"]], ["Managing tourism and sport for the future", ["sustainable tourism", "ecotourism"]]],
    "Food and health": [["Measuring food and health", ["malnutrition", "life expectancy", "measure"]], ["Food systems and the spread of diseases", ["disease", "diffusion", "food system"]], ["Stakeholders in food and health", ["stakeholder", "ngo", "government"]], ["Future health and food security and sustainability", ["food security", "gm", "future"]]],
    "Urban environments": [["Variations in urban places", ["urban", "cbd", "land use"]], ["Changing urban systems", ["urbanisation", "suburbanisation", "migration"]], ["Urban environmental and social stresses", ["pollution", "congestion", "slum"]], ["Building sustainable urban systems", ["sustainable", "smart city", "resilience"]]],
  },
  french: {
    "Identités": [["Attributs personnels", ["personnalité", "physique"]], ["Relations personnelles", ["famille", "ami"]], ["Alimentation et boissons", ["manger", "repas", "boisson"]], ["Bien-être physique", ["santé", "sport"]]],
    "Expériences": [["Routine quotidienne", ["routine", "matin"]], ["Loisirs", ["loisir", "temps libre"]], ["Vacances", ["vacances", "voyage"]], ["Fêtes et célébrations", ["fête", "anniversaire"]]],
    "Ingéniosité humaine": [["Transports", ["transport", "train", "voiture"]], ["Divertissements", ["film", "musique"]], ["Médias", ["médias", "journal", "réseaux"]], ["Technologie", ["technologie", "portable", "internet"]]],
    "Organisation sociale": [["Voisinage", ["quartier", "voisin"]], ["Éducation", ["école", "cours"]], ["Le monde du travail", ["travail", "métier"]], ["Problèmes sociaux", ["social", "problème"]]],
    "Partage de la planète": [["Climat", ["climat", "météo"]], ["Géographie physique", ["montagne", "lac", "géographie"]], ["Environnement", ["environnement", "recyclage"]], ["Problèmes mondiaux", ["mondial", "pauvreté"]]],
    Grammaire: [["Le présent", ["présent"]], ["Le passé composé et l'imparfait", ["passé composé", "imparfait"]], ["Le futur proche et le futur simple", ["futur"]], ["Le conditionnel", ["conditionnel"]], ["Pronoms et accords", ["pronom", "accord"]]],
  },
};

if (typeof module !== "undefined") module.exports = { SUBTOPICS };
