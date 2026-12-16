// =============================================
//      HackHub AI — Profile Normalizer
// =============================================
// Handles domain and skill normalization, alias resolution,
// deduplication, and safe fallback handling for participant profiles.
// Never invents skills when profile data is missing.
// =============================================

// Canonical Domain Mapping with Aliases
const DOMAIN_ALIASES = {
  // FinTech
  fintech: "FinTech",
  "financial technology": "FinTech",
  finance: "FinTech",
  banking: "FinTech",
  payments: "FinTech",
  defi: "FinTech",
  "crypto finance": "FinTech",

  // Healthcare / HealthTech
  healthcare: "Healthcare",
  healthtech: "Healthcare",
  health: "Healthcare",
  medtech: "Healthcare",
  medicine: "Healthcare",
  biotech: "Healthcare",
  "digital health": "Healthcare",

  // AI / ML
  "ai/ml": "AI/ML",
  "ai / ml": "AI/ML",
  ai: "AI/ML",
  ml: "AI/ML",
  "machine learning": "AI/ML",
  "artificial intelligence": "AI/ML",
  "deep learning": "AI/ML",
  "data science": "AI/ML",
  nlp: "AI/ML",
  "computer vision": "AI/ML",
  "generative ai": "AI/ML",
  genai: "AI/ML",
  "ai products": "AI/ML",

  // EdTech
  edtech: "EdTech",
  education: "EdTech",
  "e-learning": "EdTech",
  elearning: "EdTech",
  learning: "EdTech",
  "educational tech": "EdTech",

  // E-Commerce / Retail
  "e-commerce": "E-Commerce",
  ecommerce: "E-Commerce",
  retail: "E-Commerce",
  "e-comm": "E-Commerce",
  marketplace: "E-Commerce",
  shopping: "E-Commerce",

  // Cybersecurity
  cybersecurity: "Cybersecurity",
  security: "Cybersecurity",
  infosec: "Cybersecurity",
  cyber: "Cybersecurity",
  "network security": "Cybersecurity",
  "application security": "Cybersecurity",

  // Web3 / Blockchain
  "web3/blockchain": "Web3/Blockchain",
  web3: "Web3/Blockchain",
  blockchain: "Web3/Blockchain",
  crypto: "Web3/Blockchain",
  "smart contracts": "Web3/Blockchain",
  solidity: "Web3/Blockchain",
  dapp: "Web3/Blockchain",
  decentralized: "Web3/Blockchain",

  // ClimateTech / CleanTech
  climatetech: "ClimateTech",
  cleantech: "ClimateTech",
  climate: "ClimateTech",
  sustainability: "ClimateTech",
  environment: "ClimateTech",
  "green tech": "ClimateTech",
  "renewable energy": "ClimateTech",

  // Gaming
  gaming: "Gaming",
  "game dev": "Gaming",
  gamedev: "Gaming",
  "game development": "Gaming",
  esports: "Gaming",

  // IoT / Hardware
  iot: "IoT",
  "internet of things": "IoT",
  hardware: "IoT",
  embedded: "IoT",
  "smart devices": "IoT",
  robotics: "IoT",

  // Social Impact
  "social impact": "Social Impact",
  "civic tech": "Social Impact",
  nonprofit: "Social Impact",
  "non-profit": "Social Impact",
  community: "Social Impact",

  // DevTools / Infra
  devtools: "DevTools",
  "developer tools": "DevTools",
  infrastructure: "DevTools",
  devops: "DevTools",
  cloud: "DevTools",

  // Enterprise SaaS
  "enterprise saas": "Enterprise SaaS",
  saas: "Enterprise SaaS",
  enterprise: "Enterprise SaaS",
  b2b: "Enterprise SaaS",
  "business software": "Enterprise SaaS",

  // Web Development
  "web development": "Web Development",
  "web dev": "Web Development",

  // Mobile
  mobile: "Mobile",
  "mobile development": "Mobile",
  android: "Mobile",
  ios: "Mobile",
};

// Canonical Skill Mapping with Aliases
// NOTE: GitHub and Git must remain distinct.
// Java and JavaScript must remain distinct.
// C, C++, and C# must remain distinct.
const SKILL_ALIASES = {
  // JavaScript & TypeScript
  js: "JavaScript",
  javascript: "JavaScript",
  ts: "TypeScript",
  typescript: "TypeScript",

  // Python & Python Backend
  py: "Python",
  python: "Python",
  python3: "Python",
  "python backend": "Python Development",
  "python development": "Python Development",
  "python dev": "Python Development",
  "python web": "Python Development",

  // Web / Role Specializations
  "web dev": "Web Development",
  "web development": "Web Development",
  "frontend dev": "Frontend Development",
  "frontend development": "Frontend Development",
  "front-end development": "Frontend Development",
  "backend dev": "Backend Development",
  "backend development": "Backend Development",
  "back-end development": "Backend Development",
  "api dev": "API Development",
  "api development": "API Development",
  "database dev": "Database Development",
  "database development": "Database Development",
  "fullstack": "Full-Stack Development",
  "full stack": "Full-Stack Development",
  "full-stack": "Full-Stack Development",
  "full-stack development": "Full-Stack Development",
  "full stack development": "Full-Stack Development",
  "general programming": "General Programming",

  // AI, ML & Data Science
  ml: "Machine Learning",
  "machine learning": "Machine Learning",
  "ml engineering": "Machine Learning",
  ai: "Artificial Intelligence",
  "artificial intelligence": "Artificial Intelligence",
  dl: "Deep Learning",
  "deep learning": "Deep Learning",
  pytorch: "PyTorch",
  tensorflow: "TensorFlow",
  tf: "TensorFlow",
  keras: "Keras",
  scikit: "Scikit-Learn",
  "scikit-learn": "Scikit-Learn",
  sklearn: "Scikit-Learn",
  nlp: "NLP",
  cv: "Computer Vision",
  "computer vision": "Computer Vision",
  llm: "LLMs",
  llms: "LLMs",
  "data science": "Data Science",
  datascience: "Data Science",
  "data analytics": "Data Analytics",
  "data engineering": "Data Engineering",
  pandas: "Pandas",
  numpy: "NumPy",
  tableau: "Tableau",
  "power bi": "Power BI",

  // Frontend Frameworks & Libraries
  react: "React",
  reactjs: "React",
  "react.js": "React",
  vue: "Vue",
  vuejs: "Vue",
  "vue.js": "Vue",
  angular: "Angular",
  angularjs: "Angular",
  svelte: "Svelte",
  next: "Next.js",
  nextjs: "Next.js",
  "next.js": "Next.js",
  html: "HTML",
  html5: "HTML",
  css: "CSS",
  css3: "CSS",
  tailwind: "Tailwind CSS",
  tailwindcss: "Tailwind CSS",
  "tailwind css": "Tailwind CSS",

  // Backend Frameworks & Runtimes
  node: "Node.js",
  nodejs: "Node.js",
  "node.js": "Node.js",
  express: "Express.js",
  expressjs: "Express.js",
  "express.js": "Express.js",
  fastapi: "FastAPI",
  django: "Django",
  flask: "Flask",
  spring: "Spring Boot",
  springboot: "Spring Boot",
  "spring boot": "Spring Boot",
  nest: "NestJS",
  nestjs: "NestJS",

  // Databases
  mongo: "MongoDB",
  mongodb: "MongoDB",
  postgres: "PostgreSQL",
  postgresql: "PostgreSQL",
  mysql: "MySQL",
  redis: "Redis",
  sql: "SQL",
  nosql: "NoSQL",
  supabase: "Supabase",
  firebase: "Firebase",
  dynamodb: "DynamoDB",
  sqlite: "SQLite",
  prisma: "Prisma",

  // Cloud & DevOps & Tools
  docker: "Docker",
  k8s: "Kubernetes",
  kubernetes: "Kubernetes",
  aws: "AWS",
  amazonwebservices: "AWS",
  "amazon web services": "AWS",
  gcp: "Google Cloud",
  "google cloud": "Google Cloud",
  "google cloud platform": "Google Cloud",
  azure: "Azure",
  linux: "Linux",
  "ci/cd": "CI/CD",
  cicd: "CI/CD",
  devops: "DevOps",
  "dev ops": "DevOps",
  "cloud computing": "Cloud Computing",
  terraform: "Terraform",

  // Version Control & Platforms — STRICTLY DISTINCT!
  git: "Git",
  github: "GitHub",
  gitlab: "GitLab",

  // Languages — STRICTLY DISTINCT!
  java: "Java",
  "c++": "C++",
  cpp: "C++",
  "c#": "C#",
  csharp: "C#",
  c: "C",
  go: "Go",
  golang: "Go",
  rust: "Rust",
  ruby: "Ruby",
  php: "PHP",
  swift: "Swift",
  kotlin: "Kotlin",
  dart: "Dart",
  solidity: "Solidity",

  // Mobile
  flutter: "Flutter",
  "react native": "React Native",
  reactnative: "React Native",

  // Design
  figma: "Figma",
  ui: "UI Design",
  ux: "UX Design",
  "ui/ux": "UI/UX",
  "ui / ux": "UI/UX",
  "ui/ux design": "UI/UX",
  "ui ux": "UI/UX",
  "product design": "Product Design",
  wireframing: "Wireframing",
  prototyping: "Prototyping",

  // API
  rest: "REST APIs",
  "rest api": "REST APIs",
  "rest apis": "REST APIs",
  graphql: "GraphQL",
};

const SPECIALIZED_PILLARS = [
  "frontend",
  "design",
  "backend",
  "database",
  "aiml",
  "data",
  "cloud_devops",
  "mobile",
  "web3",
];

/**
 * Normalizes a domain string to a canonical domain name
 */
function normalizeDomain(rawDomain) {
  if (!rawDomain || typeof rawDomain !== "string") return "";
  const cleaned = rawDomain.trim().toLowerCase();
  if (!cleaned) return "";

  if (DOMAIN_ALIASES[cleaned]) {
    return DOMAIN_ALIASES[cleaned];
  }

  // Check prefix or partial match if legitimate
  for (const [alias, canonical] of Object.entries(DOMAIN_ALIASES)) {
    if (cleaned === alias || cleaned.startsWith(alias + " ") || cleaned.endsWith(" " + alias)) {
      return canonical;
    }
  }

  // Preserve title-cased fallback if unknown
  return rawDomain
    .trim()
    .split(/\s+/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(" ");
}

/**
 * Normalizes a single technical skill string to a canonical representation
 */
function normalizeSkill(rawSkill) {
  if (!rawSkill || typeof rawSkill !== "string") return null;
  const cleaned = rawSkill.trim().toLowerCase();
  if (!cleaned) return null;

  if (SKILL_ALIASES[cleaned]) {
    return SKILL_ALIASES[cleaned];
  }

  // Preserve casing for recognized symbols/words
  return rawSkill.trim();
}

/**
 * Normalizes and deduplicates a list of skills case-insensitively
 */
function normalizeSkills(skillsList) {
  if (!Array.isArray(skillsList)) return [];
  const seen = new Set();
  const normalized = [];

  for (const s of skillsList) {
    const canonical = normalizeSkill(s);
    if (canonical) {
      const lower = canonical.toLowerCase();
      if (!seen.has(lower)) {
        seen.add(lower);
        normalized.push(canonical);
      }
    }
  }

  return normalized;
}

/**
 * Categorize a normalized skill into architectural/role pillars.
 * Distinguishes Frontend vs UI/UX Design and Data Science vs ML Engineering
 * so complementary specialists (e.g. UI/UX + Frontend, Data Scientist + ML Engineer)
 * pair naturally without hardcoding team combinations.
 */
function categorizeSkill(skill) {
  const s = String(skill || "").toLowerCase().trim();
  if (!s) return "general";

  // UI/UX & Product Design
  if (
    /^(figma|ui design|ux design|ui\/ux|product design|wireframing|prototyping)$/i.test(s) ||
    /\b(ui\/ux|ux|ui design|figma|wirefram|prototyp|product design)\b/i.test(s)
  ) {
    return "design";
  }

  // Frontend & Web UI
  if (
    /^(react|vue|angular|svelte|html|css|tailwind css|next\.js|frontend development|web development)$/i.test(s) ||
    /\b(frontend|front-end|web dev|web development|client-side|responsive)\b/i.test(s)
  ) {
    return "frontend";
  }

  // Database & Storage
  if (
    /^(mongodb|postgresql|mysql|redis|sql|nosql|supabase|firebase|dynamodb|sqlite|prisma|database development)$/i.test(s) ||
    /\b(database|db|postgres|datastore|data modeling)\b/i.test(s)
  ) {
    return "database";
  }

  // Backend & APIs
  if (
    /^(node\.js|express\.js|fastapi|django|flask|spring boot|nestjs|go|rust|ruby|php|rest apis|graphql|java|backend development|api development|python development)$/i.test(s) ||
    /\b(backend|back-end|api development|rest api|server-side|microservice|python backend)\b/i.test(s)
  ) {
    return "backend";
  }

  // Data Science & Analytics (distinct from ML model engineering)
  if (
    /^(data science|data analytics|data engineering|pandas|numpy|tableau|power bi)$/i.test(s) ||
    /\b(data scien|analytics|data engineer|visualization)\b/i.test(s)
  ) {
    return "data";
  }

  // AI & Machine Learning
  if (
    /^(machine learning|artificial intelligence|deep learning|pytorch|tensorflow|keras|scikit-learn|nlp|computer vision|llms)$/i.test(s) ||
    /\b(machine learning|deep learning|artificial intelligence|neural|computer vision|llm)\b/i.test(s)
  ) {
    return "aiml";
  }

  // Cloud, DevOps & Infrastructure
  if (
    /^(docker|kubernetes|aws|google cloud|azure|linux|ci\/cd|devops|cloud computing|terraform|git|github|gitlab)$/i.test(s) ||
    /\b(cloud|devops|infra|k8s|container|terraform|ci\/cd)\b/i.test(s)
  ) {
    return "cloud_devops";
  }

  // Mobile
  if (
    /^(flutter|react native|swift|kotlin|dart|android|ios)$/i.test(s) ||
    /\b(mobile|app dev|android|ios)\b/i.test(s)
  ) {
    return "mobile";
  }

  // Web3 / Blockchain
  if (
    /^(solidity|smart contracts)$/i.test(s) ||
    /\b(blockchain|web3|ethereum|smart contract)\b/i.test(s)
  ) {
    return "web3";
  }

  // Full-stack explicit marker
  if (/full-?stack/i.test(s)) {
    return "fullstack";
  }

  return "general";
}

/**
 * Derives a transparent fallback domain from skills and technology preferences
 * when a participant hasn't specified a preferredDomain.
 */
function inferDomainFromProfile(skills, technologyPreferences, domainInterests) {
  if (Array.isArray(domainInterests) && domainInterests.length > 0) {
    for (const d of domainInterests) {
      const normalized = normalizeDomain(d);
      if (normalized) return { domain: normalized, isInferred: true, source: "domainInterests" };
    }
  }

  const skillsText = [...(skills || []), ...(technologyPreferences || [])]
    .map((s) => String(s).toLowerCase())
    .join(" ");

  if (/pytorch|tensorflow|machine learning|deep learning|nlp|vision|scikit|pandas|llm|data science/i.test(skillsText)) {
    return { domain: "AI/ML", isInferred: true, source: "skills" };
  }
  if (/solidity|blockchain|smart contracts|ethereum|web3/i.test(skillsText)) {
    return { domain: "Web3/Blockchain", isInferred: true, source: "skills" };
  }
  if (/finance|trading|banking|payment|stripe|fintech/i.test(skillsText)) {
    return { domain: "FinTech", isInferred: true, source: "skills" };
  }
  if (/health|clinical|medical|biotech|patient/i.test(skillsText)) {
    return { domain: "Healthcare", isInferred: true, source: "skills" };
  }
  if (/flutter|react native|swift|kotlin|ios|android/i.test(skillsText)) {
    return { domain: "Mobile", isInferred: true, source: "skills" };
  }
  if (/kubernetes|docker|aws|gcp|azure|devops/i.test(skillsText)) {
    return { domain: "DevTools", isInferred: true, source: "skills" };
  }
  if (/unity|unreal|godot|game/i.test(skillsText)) {
    return { domain: "Gaming", isInferred: true, source: "skills" };
  }

  return { domain: "", isInferred: false, source: "none" };
}

/**
 * Normalizes participant profile data from Registration and User models.
 * Never fabricates skills when profile fields are missing.
 */
function normalizeParticipant(registration, user = {}) {
  const student =
    registration && registration.student && typeof registration.student === "object"
      ? registration.student
      : user || {};

  // Combine real declared primary/secondary skills & tech preferences without inventing any
  const primarySkills = normalizeSkills([
    ...(Array.isArray(registration?.skills) ? registration.skills : []),
    ...(Array.isArray(student?.skills) ? student.skills : []),
  ]);

  const secondarySkills = normalizeSkills([
    ...(Array.isArray(registration?.secondarySkills) ? registration.secondarySkills : []),
    ...(Array.isArray(student?.secondarySkills) ? student.secondarySkills : []),
    ...(Array.isArray(registration?.technologyPreferences) ? registration.technologyPreferences : []),
    ...(Array.isArray(student?.technologyPreferences) ? student.technologyPreferences : []),
    ...(Array.isArray(student?.knownTechnologies) ? student.knownTechnologies : []),
    ...(Array.isArray(student?.customTechnologies) ? student.customTechnologies : []),
  ]);

  const skills = normalizeSkills([...primarySkills, ...secondarySkills]);

  // Preferred Domain
  const firstUserDomain = Array.isArray(student?.preferredDomains) ? student.preferredDomains[0] : "";
  const firstCustomDomain = Array.isArray(student?.customDomains) ? student.customDomains[0] : "";
  let preferredDomain = normalizeDomain(
    registration?.preferredDomain || student?.preferredDomain || firstUserDomain || firstCustomDomain || ""
  );
  let isInferredDomain = false;
  let domainInferenceSource = preferredDomain ? "declared" : "none";

  const rawInterests = [
    ...(Array.isArray(registration?.domainInterests) ? registration.domainInterests : []),
    ...(Array.isArray(student?.domainInterests) ? student.domainInterests : []),
    ...(Array.isArray(student?.preferredDomains) ? student.preferredDomains : []),
    ...(Array.isArray(student?.customDomains) ? student.customDomains : []),
    ...(Array.isArray(student?.interests) ? student.interests : []),
  ];

  if (!preferredDomain) {
    const inferred = inferDomainFromProfile(skills, secondarySkills, rawInterests);
    if (inferred.domain) {
      preferredDomain = inferred.domain;
      isInferredDomain = true;
      domainInferenceSource = inferred.source;
    }
  }

  // Domain interests
  const domainInterests = [
    ...new Set(rawInterests.map(normalizeDomain).filter(Boolean)),
  ];

  // Pillar counts across declared skills
  const pillarCounts = {
    frontend: 0,
    design: 0,
    backend: 0,
    database: 0,
    aiml: 0,
    data: 0,
    cloud_devops: 0,
    mobile: 0,
    web3: 0,
    general: 0,
  };

  skills.forEach((skill) => {
    const pillar = categorizeSkill(skill);
    if (pillar === "fullstack") {
      pillarCounts.frontend += 1;
      pillarCounts.backend += 1;
    } else {
      pillarCounts[pillar] = (pillarCounts[pillar] || 0) + 1;
    }
  });

  const activeSpecializedPillars = SPECIALIZED_PILLARS.filter((p) => (pillarCounts[p] || 0) > 0);
  const specializedSkillCount = activeSpecializedPillars.reduce((acc, p) => acc + pillarCounts[p], 0);
  const hasSpecializedSkills = activeSpecializedPillars.length > 0;

  // Preferred role & collaboration preference if supplied
  const preferredRole = String(registration?.preferredRole || student?.preferredRole || "").trim();
  const collaborationPreferences = String(
    registration?.collaborationPreferences || student?.collaborationPreferences || ""
  ).trim();

  // Determine Primary Role and Contribution from real skills (without inventing claims)
  let primaryRole = "Participant";
  let contribution = "General collaboration (profile skills not yet specified)";

  if (preferredRole) {
    primaryRole = preferredRole;
  }

  const rankedPillars = activeSpecializedPillars
    .map((p) => ({ pillar: p, count: pillarCounts[p] }))
    .sort((a, b) => b.count - a.count);

  if (pillarCounts.frontend > 0 && pillarCounts.backend > 0) {
    if (!preferredRole) primaryRole = "Full-Stack Developer";
    contribution = `Frontend & backend development (${skills.slice(0, 4).join(", ")})`;
  } else if (rankedPillars.length > 0) {
    const topPillar = rankedPillars[0].pillar;
    const roleMap = {
      aiml: ["AI / ML Engineer", "Machine learning & model pipelines"],
      data: ["Data Scientist", "Data science & analytics pipelines"],
      frontend: ["Frontend Developer", "Frontend & user interface implementation"],
      design: ["UI/UX Designer", "Interface design & user experience"],
      backend: ["Backend Developer", "Server-side logic & API development"],
      database: ["Database Specialist", "Database schemas & data storage"],
      cloud_devops: ["Cloud / DevOps Engineer", "Cloud infrastructure & deployment workflows"],
      mobile: ["Mobile Developer", "Mobile application development"],
      web3: ["Blockchain Developer", "Smart contracts & decentralized logic"],
    };
    const [defaultRole, baseContribution] = roleMap[topPillar] || [
      "Developer",
      "Technical implementation",
    ];
    if (!preferredRole) primaryRole = defaultRole;
    contribution = skills.length > 0 ? `${baseContribution} (${skills.slice(0, 4).join(", ")})` : baseContribution;
  } else if (skills.length > 0) {
    if (!preferredRole) primaryRole = "General Developer";
    contribution = `General programming (${skills.slice(0, 4).join(", ")})`;
  }

  // Experience level / technical proficiency
  const rawExp = String(
    registration?.experienceLevel || student?.experienceLevel || student?.technicalProficiency || "beginner"
  ).toLowerCase();
  const experienceLevel = ["advanced", "intermediate", "beginner"].includes(rawExp) ? rawExp : "beginner";

  const userId = student._id ? student._id.toString() : String(student || registration?.student || "");

  return {
    registrationId: registration?._id ? registration._id.toString() : null,
    userId,
    _id: userId,
    name: student.name || "Participant",
    email: student.email || "",
    preferredDomain,
    isInferredDomain,
    domainInferenceSource,
    domainInterests,
    primarySkills,
    secondarySkills,
    skills,
    pillarCounts,
    activeSpecializedPillars,
    specializedSkillCount,
    hasSpecializedSkills,
    primaryRole,
    preferredRole: preferredRole || primaryRole,
    collaborationPreferences,
    contribution,
    experienceLevel,
    teamFormationMode: registration?.teamFormationMode || null,
  };
}

module.exports = {
  DOMAIN_ALIASES,
  SKILL_ALIASES,
  SPECIALIZED_PILLARS,
  normalizeDomain,
  normalizeSkill,
  normalizeSkills,
  categorizeSkill,
  inferDomainFromProfile,
  normalizeParticipant,
};
