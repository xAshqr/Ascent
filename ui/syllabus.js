// IB syllabus topics with the words that usually give them away, for sorting resources.
// Edit freely: a topic is { name, kw: [words or short phrases] }. Matching ignores case and accents.
// "match" lists names a class or file might use for the whole subject.
const SYLLABUS = {
  math: {
    match: ["math", "maths", "mathematics", "mth", "mat", "mai", "math ai", "maths ai", "applications and interpretation", "aihl", "ai hl"],
    topics: [
      { name: "Number and algebra", kw: ["number and algebra", "sequence", "sequences", "series", "arithmetic", "geometric", "compound interest", "annuity", "amortisation", "amortization", "loan", "logarithm", "logarithms", "exponent", "exponents", "scientific notation", "complex number", "complex numbers", "matrix", "matrices", "eigenvalue", "eigenvalues", "percentage error", "approximation"] },
      { name: "Functions", kw: ["functions", "function", "domain", "range", "inverse function", "composite", "linear model", "quadratic", "exponential model", "logistic", "sinusoidal", "transformation", "transformations", "asymptote", "piecewise", "modelling", "modeling"] },
      { name: "Geometry and trigonometry", kw: ["geometry", "trigonometry", "trig", "sine rule", "cosine rule", "bearing", "bearings", "triangle", "volume", "surface area", "voronoi", "vector", "vectors", "graph theory", "adjacency", "spanning tree", "kruskal", "prim", "chinese postman", "travelling salesman", "radian", "radians", "unit circle"] },
      { name: "Statistics and probability", kw: ["statistics", "stats", "probability", "mean", "median", "standard deviation", "regression", "correlation", "chi squared", "chi-squared", "hypothesis", "t test", "t-test", "normal distribution", "binomial", "poisson", "sampling", "histogram", "box plot", "spearman", "pearson", "confidence interval", "markov", "random variable"] },
      { name: "Calculus", kw: ["calculus", "derivative", "derivatives", "differentiation", "differentiate", "integral", "integrals", "integration", "gradient", "tangent", "optimisation", "optimization", "rate of change", "differential equation", "differential equations", "euler's method", "euler", "slope field", "area under", "trapezoidal", "phase portrait"] }
    ]
  },
  physics: {
    match: ["physics", "phys", "phy"],
    topics: [
      { name: "A.1 Kinematics", kw: ["a.1", "kinematics", "displacement", "velocity", "acceleration", "suvat", "projectile", "projectiles", "projectile motion", "free fall"] },
      { name: "A.2 Forces and momentum", kw: ["a.2", "forces", "force", "momentum", "newton's laws", "newton", "friction", "impulse", "free body", "circular motion", "centripetal", "collision", "collisions"] },
      { name: "A.3 Work, energy and power", kw: ["a.3", "work done", "energy", "power", "efficiency", "kinetic energy", "potential energy", "conservation of energy", "energy density"] },
      { name: "A.4 Rigid body mechanics", kw: ["a.4", "rigid body", "torque", "moment of inertia", "angular momentum", "angular velocity", "rotational", "rotation"] },
      { name: "A.5 Relativity", kw: ["a.5", "relativity", "lorentz", "time dilation", "length contraction", "spacetime", "space-time", "reference frame", "galilean"] },
      { name: "B.1 Thermal energy transfers", kw: ["b.1", "thermal", "temperature", "specific heat", "latent heat", "conduction", "convection", "radiation", "black body", "stefan-boltzmann", "wien"] },
      { name: "B.2 Greenhouse effect", kw: ["b.2", "greenhouse", "albedo", "emissivity", "climate", "solar constant"] },
      { name: "B.3 Gas laws", kw: ["b.3", "gas laws", "ideal gas", "pressure", "boyle", "charles", "kinetic theory", "mole", "avogadro"] },
      { name: "B.4 Thermodynamics", kw: ["b.4", "thermodynamics", "entropy", "first law", "second law", "carnot", "heat engine", "isothermal", "adiabatic", "isobaric"] },
      { name: "B.5 Current and circuits", kw: ["b.5", "circuit", "circuits", "current", "resistance", "resistor", "resistors", "voltage", "potential difference", "ohm", "emf", "internal resistance", "resistivity", "kirchhoff", "potential divider"] },
      { name: "C.1 Simple harmonic motion", kw: ["c.1", "simple harmonic", "shm", "oscillation", "oscillations", "pendulum", "mass-spring"] },
      { name: "C.2 Wave model", kw: ["c.2", "wave model", "wavelength", "frequency", "transverse", "longitudinal", "wave speed"] },
      { name: "C.3 Wave phenomena", kw: ["c.3", "wave phenomena", "reflection", "refraction", "snell", "diffraction", "interference", "double slit", "young", "superposition"] },
      { name: "C.4 Standing waves and resonance", kw: ["c.4", "standing wave", "standing waves", "resonance", "harmonics", "nodes", "antinodes", "damping"] },
      { name: "C.5 Doppler effect", kw: ["c.5", "doppler", "redshift", "blueshift"] },
      { name: "D.1 Gravitational fields", kw: ["d.1", "gravitational", "gravity", "kepler", "orbit", "orbits", "orbital", "escape velocity", "satellite"] },
      { name: "D.2 Electric and magnetic fields", kw: ["d.2", "electric field", "electric fields", "magnetic field", "magnetic fields", "coulomb", "electric potential", "field lines", "capacitance"] },
      { name: "D.3 Motion in electromagnetic fields", kw: ["d.3", "electromagnetic fields", "lorentz force", "charged particle", "magnetic force", "mass spectrometer"] },
      { name: "D.4 Induction", kw: ["d.4", "induction", "faraday", "lenz", "magnetic flux", "flux", "generator", "transformer", "emf induced"] },
      { name: "E.1 Structure of the atom", kw: ["e.1", "atom", "atomic structure", "rutherford", "nucleus", "energy levels", "emission spectra", "absorption spectra", "spectra"] },
      { name: "E.2 Quantum physics", kw: ["e.2", "quantum", "photoelectric", "photon", "photons", "wave-particle", "de broglie", "compton"] },
      { name: "E.3 Radioactive decay", kw: ["e.3", "radioactive", "radioactivity", "decay", "half-life", "half life", "alpha", "beta", "gamma", "binding energy", "isotope", "isotopes"] },
      { name: "E.4 Fission", kw: ["e.4", "fission", "nuclear reactor", "chain reaction", "moderator", "control rods"] },
      { name: "E.5 Fusion and stars", kw: ["e.5", "fusion", "star", "stars", "stellar", "hertzsprung", "hr diagram", "main sequence", "luminosity", "parallax"] }
    ]
  },
  cs: {
    match: ["computer science", "comp sci", "compsci", "cs", "csc", "comp", "computing"],
    topics: [
      { name: "A1 Computer fundamentals", kw: ["a1", "computer fundamentals", "cpu", "gpu", "ram", "rom", "cache", "register", "registers", "logic gate", "logic gates", "truth table", "truth tables", "binary", "hexadecimal", "data representation", "operating system", "operating systems", "compression", "cloud computing", "fetch decode execute", "fetch-decode-execute", "compiler", "interpreter", "translation", "control system", "control systems"] },
      { name: "A2 Networks", kw: ["a2", "network", "networks", "networking", "tcp", "ip address", "protocol", "protocols", "lan", "wan", "router", "switch", "packet", "packets", "firewall", "encryption", "osi", "dns", "http", "https", "topology", "bandwidth"] },
      { name: "A3 Databases", kw: ["a3", "database", "databases", "sql", "query", "queries", "relational", "primary key", "foreign key", "normalisation", "normalization", "erd", "entity relationship", "transaction", "acid", "data warehouse"] },
      { name: "A4 Machine learning", kw: ["a4", "machine learning", "ml", "neural network", "neural networks", "training data", "supervised", "unsupervised", "reinforcement learning", "clustering", "classification", "linear regression", "decision tree", "ai ethics"] },
      { name: "B1 Computational thinking", kw: ["b1", "computational thinking", "decomposition", "abstraction", "pattern recognition", "algorithm design", "flowchart", "flowcharts", "pseudocode", "trace table", "trace tables"] },
      { name: "B2 Programming", kw: ["b2", "programming", "python", "java", "variable", "variables", "loop", "loops", "iteration", "selection", "recursion", "string", "strings", "array", "arrays", "file handling", "exception", "exceptions", "debugging", "searching", "sorting", "binary search", "linear search", "bubble sort", "selection sort", "big o"] },
      { name: "B3 Object-oriented programming", kw: ["b3", "object-oriented", "object oriented", "oop", "inheritance", "polymorphism", "encapsulation", "constructor", "uml"] },
      { name: "B4 Abstract data types", kw: ["b4", "abstract data type", "abstract data types", "adt", "stack", "stacks", "queue", "queues", "linked list", "linked lists", "binary tree", "binary search tree", "bst", "hash table", "hash tables"] }
    ]
  },
  geo: {
    match: ["geography", "geo", "geog"],
    topics: [
      { name: "Changing population", kw: ["changing population", "population", "populations", "migration", "migrant", "migrants", "demographic", "demography", "dependency ratio", "fertility", "ageing", "aging", "refugee", "refugees", "megacity", "megacities", "population pyramid", "gender"] },
      { name: "Global climate", kw: ["global climate", "climate change", "greenhouse", "global warming", "carbon", "emissions", "albedo", "feedback", "adaptation", "mitigation", "ipcc", "atmosphere", "energy balance"] },
      { name: "Resource consumption and security", kw: ["resource", "resources", "resource security", "water security", "food security", "energy security", "consumption", "ecological footprint", "nexus", "sdg", "sdgs", "poverty", "circular economy"] },
      { name: "Freshwater", kw: ["freshwater", "river", "rivers", "drainage basin", "flood", "floods", "flooding", "hydrograph", "aquifer", "dam", "dams", "irrigation", "groundwater", "wetland", "wetlands"] },
      { name: "Oceans and coasts", kw: ["ocean", "oceans", "coast", "coasts", "coastal", "coastal erosion", "mangrove", "mangroves", "coral", "el nino", "sea level", "fisheries"] },
      { name: "Extreme environments", kw: ["extreme environment", "extreme environments", "glacier", "glaciers", "glacial", "desert", "deserts", "periglacial", "permafrost", "mountain", "mountains", "polar"] },
      { name: "Geophysical hazards", kw: ["geophysical", "hazard", "hazards", "earthquake", "earthquakes", "volcano", "volcanoes", "volcanic", "tsunami", "landslide", "tectonic", "plate boundary", "seismic", "disaster"] },
      { name: "Leisure, tourism and sport", kw: ["leisure", "tourism", "tourist", "tourists", "sport", "sports", "olympic", "olympics", "ecotourism"] },
      { name: "Food and health", kw: ["food and health", "nutrition", "disease", "diseases", "malaria", "health", "famine", "obesity", "agriculture", "pandemic"] },
      { name: "Urban environments", kw: ["urban", "city", "cities", "suburb", "suburbs", "gentrification", "slum", "slums", "informal settlement", "smart city", "urban sprawl", "urbanisation", "urbanization"] }
    ]
  },
  french: {
    match: ["french", "francais", "ab initio", "fle", "fr", "fre", "fra"],
    topics: [
      { name: "Identités", kw: ["identites", "identite", "identity", "identities", "famille", "family", "personnalite", "routine", "sante", "health", "apparence", "description physique", "nationalite"] },
      { name: "Expériences", kw: ["experiences", "experience", "vacances", "holidays", "holiday", "voyage", "voyages", "travel", "loisirs", "leisure", "fetes", "fete", "festival", "festivals", "souvenirs", "sejour"] },
      { name: "Ingéniosité humaine", kw: ["ingeniosite", "ingenuity", "technologie", "technology", "medias", "media", "transport", "transports", "divertissement", "internet", "reseaux sociaux", "social media", "telephone"] },
      { name: "Organisation sociale", kw: ["organisation sociale", "social organization", "ecole", "school", "travail", "work", "emploi", "job", "communaute", "community", "quartier", "neighbourhood", "metier", "metiers"] },
      { name: "Partage de la planète", kw: ["partage de la planete", "sharing the planet", "environnement", "environment", "climat", "pollution", "recyclage", "recycling", "meteo", "weather", "droits", "planete"] },
      { name: "Grammaire", kw: ["grammaire", "grammar", "conjugaison", "conjugation", "passe compose", "imparfait", "futur", "conditionnel", "subjonctif", "verbes", "verbs", "tense", "tenses", "pronoms", "accord"] }
    ]
  },
  english: {
    match: ["english", "lang lit", "language and literature", "langlit", "english a", "eng", "ll", "lal"],
    topics: [
      { name: "Paper 1: non-literary texts", kw: ["paper 1", "p1", "guided analysis", "non-literary", "advertisement", "advert", "infographic", "editorial", "cartoon", "speech", "blog", "brochure", "unseen"] },
      { name: "Paper 2: comparative essay", kw: ["paper 2", "p2", "comparative essay", "comparative", "compare"] },
      { name: "Individual oral", kw: ["individual oral", "io", "global issue", "oral"] },
      { name: "Works studied", kw: ["novel", "play", "poem", "poems", "poetry", "shakespeare", "othello", "iago", "desdemona", "act", "scene", "character", "characters", "chapter", "literary"] },
      { name: "Readers, writers and texts", kw: ["readers, writers and texts", "readers writers and texts", "audience", "purpose", "context of production", "context of reception"] },
      { name: "Time and space", kw: ["time and space", "historical context", "cultural context", "representation"] },
      { name: "Intertextuality", kw: ["intertextuality", "intertextual", "connecting texts", "genre", "conventions"] }
    ]
  },
  tok: {
    match: ["tok", "theory of knowledge"],
    topics: [
      { name: "Knowledge and the knower", kw: ["knowledge and the knower", "knower", "knowers", "core theme", "perspective", "perspectives", "bias", "certainty", "truth"] },
      { name: "Optional themes", kw: ["optional theme", "knowledge and technology", "knowledge and language", "knowledge and politics", "knowledge and religion", "indigenous societies", "technology", "language", "politics", "religion", "indigenous"] },
      { name: "Areas of knowledge", kw: ["areas of knowledge", "aok", "history", "human sciences", "natural sciences", "the arts", "arts", "mathematics"] },
      { name: "TOK exhibition", kw: ["exhibition", "iapt", "prompt", "prompts", "object", "objects"] },
      { name: "TOK essay", kw: ["essay", "prescribed title", "prescribed titles", "pt", "knowledge question", "knowledge questions", "claim", "counterclaim"] }
    ]
  },
  ee: {
    match: ["extended essay", "ee"],
    topics: [
      { name: "Research question", kw: ["research question", "rq", "topic", "subject choice"] },
      { name: "Sources and research", kw: ["sources", "source", "research", "bibliography", "citation", "citations", "referencing", "mla", "apa", "database", "jstor"] },
      { name: "Drafts and writing", kw: ["draft", "drafts", "first draft", "final draft", "outline", "structure", "writing", "word count"] },
      { name: "Reflections (RPPF)", kw: ["reflection", "reflections", "rppf", "reflection session", "viva voce", "supervisor"] },
      { name: "Criteria and guides", kw: ["criteria", "criterion", "assessment criteria", "guide", "exemplar", "exemplars", "rubric"] }
    ]
  },
  cas: {
    // Official CAS records live in ManageBac; this section is for planning and everything around it
    match: ["cas", "creativity activity service", "creativity, activity, service"],
    topics: [
      { name: "Project planning", kw: ["cas project", "project", "plan", "planning", "proposal", "timeline", "collaborative", "budget"] },
      { name: "Experience ideas", kw: ["idea", "ideas", "experience", "experiences", "creativity", "activity", "service", "volunteering", "volunteer", "club", "opportunity"] },
      { name: "Reflection drafts", kw: ["reflection", "reflections", "journal", "draft"] },
      { name: "Learning outcomes", kw: ["learning outcome", "learning outcomes", "lo", "lo1", "lo2", "lo3", "lo4", "lo5", "lo6", "lo7"] },
      { name: "Guides and examples", kw: ["guide", "handbook", "example", "examples", "exemplar", "requirements", "managebac", "form", "forms"] }
    ]
  }
};

// ---------- sorting ----------

const GENERIC = /^(paper \d|p\d|oral|compare|comparative|class|classes|object|objects|energy|power|work|climate|health|leisure|range|domain|mean|string)$/i;

// lower case, no accents, words separated by single spaces, padded so " word " matches whole words
function sortNorm(s) {
  return " " + String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9.']+/g, " ").replace(/\s+/g, " ").trim() + " ";
}
function sortHits(text, words) {
  let n = 0;
  for (const w of words) { const k = sortNorm(w); if (k.trim() && text.includes(k)) n++; }
  return n;
}
// like sortHits, but a phrase ("specific heat", "linked list") counts double: it's far more telling than one word
function phraseHits(text, words) {
  let n = 0;
  for (const w of words) { const k = sortNorm(w); if (k.trim() && text.includes(k)) n += k.trim().includes(" ") ? 2 : 1; }
  return n;
}
// The syllabus entry for one of your subjects, by id or by name
function syllabusFor(sub) {
  if (SYLLABUS[sub.id]) return SYLLABUS[sub.id];
  const n = sortNorm(sub.name);
  return Object.values(SYLLABUS).find(l => l.match.some(m => n.includes(sortNorm(m)))) || null;
}
// The topics to sort into: yours (with syllabus keywords where the names line up), else the syllabus's
function topicsFor(sub) {
  const lib = syllabusFor(sub), libTopics = lib ? lib.topics : [];
  if (!sub.topics || !sub.topics.length) return libTopics;
  return sub.topics.map(name => {
    const n = sortNorm(name);
    const m = libTopics.find(t => { const tn = sortNorm(t.name); return tn === n || tn.includes(n) || n.includes(tn) || n.startsWith(tn.split(" ").slice(0, 2).join(" ") + " "); });
    return { name, kw: [name, ...(m ? m.kw : name.split(/\s+/).filter(w => w.length > 3))] };
  });
}

/**
 * Sort one resource. item: { title, from, course, topic, url }
 *  - from/course: the class it came from (Classroom class name or a ManageBac page title)
 *  - topic: Classroom's own topic, if any
 * classMap: { "normalised class name": subjectId } learned from you.
 * Returns { subject, topic, sure } where sure means "file it without asking".
 */
function sortResource(item, subjects, classMap) {
  const title = sortNorm(item.title), place = sortNorm((item.course || "") + " " + (item.from || "")), hint = sortNorm(item.topic || "");
  let path = ""; try { path = sortNorm(decodeURIComponent(new URL(item.url).pathname).replace(/[-_/]/g, " ")); } catch {}
  const text = title + path;
  // subject: a class you've matched before wins outright
  const classKey = sortNorm(item.course || item.from).trim();
  let subject = classKey && classMap ? classMap[classKey] || null : null, sure = !!subject;
  if (!subject) {
    const scored = subjects.map(sub => {
      const lib = syllabusFor(sub), names = [sub.name, ...(lib ? lib.match : [])];
      let s = 4 * sortHits(place, names) + 3 * sortHits(text, names);
      for (const t of topicsFor(sub)) {
        const kw = t.kw.filter(w => !GENERIC.test(w)); // "Paper 1" says nothing about the subject
        s += Math.min(2, phraseHits(text, kw)) + 2 * Math.min(1, sortHits(hint, kw));
      }
      return { id: sub.id, s };
    }).sort((a, b) => b.s - a.s);
    if (scored[0] && scored[0].s > 0) {
      subject = scored[0].id;
      const second = scored[1]?.s || 0;
      sure = (scored[0].s >= 3 && scored[0].s >= 2 * second) || (scored[0].s >= 2 && second === 0);
    }
  }
  // topic, within that subject
  let topic = "";
  const sub = subjects.find(s => s.id === subject);
  if (sub) {
    // weak words ("energy", "power", "work") don't decide a topic on their own either
    const scored = topicsFor(sub).map(t => { const kw = t.kw.filter(w => !GENERIC.test(w)); return { name: t.name, s: 5 * sortHits(hint, [t.name]) + 2 * sortHits(hint, kw) + 3 * sortHits(text, [t.name]) + sortHits(text, kw) }; })
      .sort((a, b) => b.s - a.s);
    if (scored[0] && scored[0].s >= 1 && scored[0].s > (scored[1]?.s || 0)) topic = scored[0].name;
  }
  return { subject, topic, sure };
}

if (typeof module !== "undefined") module.exports = { SYLLABUS, sortResource, topicsFor, syllabusFor, sortNorm };
