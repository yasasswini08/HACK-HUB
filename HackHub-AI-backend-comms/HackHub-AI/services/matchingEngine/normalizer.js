// =============================================
//      HackHub AI — Profile Normalizer
// =============================================
// Handles domain and skill normalization, alias resolution,
// deduplication, and safe fallback handling for participant profiles.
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

  // Enterprise SaaS
  "enterprise saas": "Enterprise SaaS",
  saas: "Enterprise SaaS",
  enterprise: "Enterprise SaaS",
  b2b: "Enterprise SaaS",
  "business software": "Enterprise SaaS",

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

  // Python
  py: "Python",
  python: "Python",
  python3: "Python",

  // AI & ML
  ml: "Machine Learning",
  "machine learning": "Machine Learning",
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
  pandas: "Pandas",
  numpy: "NumPy",
  nlp: "NLP",
  cv: "Computer Vision",
  "computer vision": "Computer Vision",
  llm: "LLMs",
  llms: "LLMs",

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

  // Version Control & Platforms — DISTINCT!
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

  // API
  rest: "REST APIs",
  "rest api": "REST APIs",
  "rest apis": "REST APIs",
  graphql: "GraphQL",
};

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
 * Categorize a normalized skill into architectural pillars
 */
function categorizeSkill(skill) {
  const s = String(skill || "").toLowerCase().trim();

  // Frontend & UI
  if (/^(react|vue|angular|svelte|html|css|tailwind css|next\.js|ui design|ux design|ui\/ux|figma)$/i.test(s) ||
      /frontend|client|ui|ux|responsive/i.test(s)) {
    return "frontend";
  }

  // Backend & APIs
  if (/^(node\.js|express\.js|fastapi|django|flask|spring boot|nestjs|go|rust|ruby|php|rest apis|graphql|java)$/i.test(s) ||
      /backend|api|server|microservice/i.test(s)) {
    return "backend";
  }

  // Database & Storage
  if (/^(mongodb|postgresql|mysql|redis|sql|nosql|supabase|firebase|dynamodb)$/i.test(s) ||
      /database|db|postgres|datastore/i.test(s)) {
    return "database";
  }

  // AI & Machine Learning
  if (/^(machine learning|artificial intelligence|deep learning|pytorch|tensorflow|keras|scikit-learn|pandas|numpy|nlp|computer vision|llms)$/i.test(s) ||
      /ai|ml|data science|vision|neural/i.test(s)) {
    return "aiml";
  }

  // Cloud, DevOps & Infrastructure
  if (/^(docker|kubernetes|aws|google cloud|azure|linux|ci\/cd|git|github|gitlab)$/i.test(s) ||
      /cloud|devops|infra|k8s/i.test(s)) {
    return "cloud_devops";
  }

  // Mobile
  if (/^(flutter|react native|swift|kotlin|dart|android|ios)$/i.test(s) ||
      /mobile|app dev/i.test(s)) {
    return "mobile";
  }

  // Web3 / Blockchain
  if (/^(solidity|smart contracts)$/i.test(s) ||
      /blockchain|web3|ethereum/i.test(s)) {
    return "web3";
  }

  return "general";
}

/**
 * Derives a transparent fallback domain from skills and technology preferences
 * when a participant hasn't specified a preferredDomain.
 */
function inferDomainFromProfile(skills, technologyPreferences, domainInterests) {
  // First check if domainInterests has an explicit valid domain
  if (Array.isArray(domainInterests) && domainInterests.length > 0) {
    for (const d of domainInterests) {
      const normalized = normalizeDomain(d);
      if (normalized) return { domain: normalized, isInferred: true, source: "domainInterests" };
    }
  }

  // Check technical signals from skills
  const skillsText = [...(skills || []), ...(technologyPreferences || [])].map((s) => String(s).toLowerCase()).join(" ");

  if (/pytorch|tensorflow|machine learning|deep learning|nlp|vision|scikit|pandas|llm/i.test(skillsText)) {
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
 * Normalizes participant profile data from Registration and User models
 */
function normalizeParticipant(registration, user = {}) {
  const student = (registration && registration.student && typeof registration.student === "object")
    ? registration.student
    : user || {};

  // Raw skills combined from Registration and User
  const rawSkills = [
    ...(Array.isArray(registration?.skills) ? registration.skills : []),
    ...(Array.isArray(student?.skills) ? student.skills : []),
    ...(Array.isArray(registration?.technologyPreferences) ? registration.technologyPreferences : []),
    ...(Array.isArray(student?.technologyPreferences) ? student.technologyPreferences : []),
  ];
  const skills = normalizeSkills(rawSkills);

  // Preferred Domain
  let preferredDomain = normalizeDomain(registration?.preferredDomain || student?.preferredDomain || "");
  let isInferredDomain = false;
  let domainInferenceSource = "declared";

  if (!preferredDomain) {
    const rawInterests = [
      ...(Array.isArray(registration?.domainInterests) ? registration.domainInterests : []),
      ...(Array.isArray(student?.domainInterests) ? student.domainInterests : []),
      ...(Array.isArray(student?.interests) ? student.interests : []),
    ];
    const inferred = inferDomainFromProfile(skills, registration?.technologyPreferences, rawInterests);
    if (inferred.domain) {
      preferredDomain = inferred.domain;
      isInferredDomain = true;
      domainInferenceSource = inferred.source;
    }
  }

  // Domain interests
  const domainInterests = [
    ...new Set(
      [
        ...(Array.isArray(registration?.domainInterests) ? registration.domainInterests : []),
        ...(Array.isArray(student?.domainInterests) ? student.domainInterests : []),
        ...(Array.isArray(student?.interests) ? student.interests : []),
      ]
        .map(normalizeDomain)
        .filter(Boolean)
    ),
  ];

  // Pillar counts
  const pillarCounts = {
    frontend: 0,
    backend: 0,
    database: 0,
    aiml: 0,
    cloud_devops: 0,
    mobile: 0,
    web3: 0,
    general: 0,
  };

  skills.forEach((skill) => {
    const pillar = categorizeSkill(skill);
    pillarCounts[pillar] = (pillarCounts[pillar] || 0) + 1;
  });

  // Determine Primary Role and Contribution
  let primaryRole = "Full-Stack Developer";
  let contribution = "Full-stack development and end-to-end implementation";

  if (pillarCounts.aiml > 0 && pillarCounts.aiml >= pillarCounts.frontend && pillarCounts.aiml >= pillarCounts.backend) {
    primaryRole = "AI / ML Engineer";
    contribution = "Model architectures, AI pipelines, and algorithmic reasoning";
  } else if (pillarCounts.frontend > 0 && pillarCounts.frontend >= pillarCounts.backend) {
    primaryRole = "Frontend & UI Developer";
    contribution = "Responsive interface architecture, client state, and user experience";
  } else if (pillarCounts.backend > 0 && pillarCounts.backend >= pillarCounts.frontend) {
    primaryRole = "Backend & API Engineer";
    contribution = "API design, backend logic, and server-side architecture";
  } else if (pillarCounts.database > 0 && pillarCounts.database >= pillarCounts.frontend) {
    primaryRole = "Database Architect";
    contribution = "Data schemas, indexing, and persistent storage management";
  } else if (pillarCounts.cloud_devops > 0) {
    primaryRole = "Cloud & DevOps Engineer";
    contribution = "Containerization, deployment infrastructure, and CI/CD automation";
  } else if (pillarCounts.mobile > 0) {
    primaryRole = "Mobile App Developer";
    contribution = "Cross-platform mobile client architecture and native integration";
  } else if (pillarCounts.web3 > 0) {
    primaryRole = "Web3 & Blockchain Engineer";
    contribution = "Smart contract implementation and decentralized protocols";
  }

  // Experience level
  const rawExp = String(registration?.experienceLevel || student?.experienceLevel || "beginner").toLowerCase();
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
    skills,
    pillarCounts,
    primaryRole,
    contribution,
    experienceLevel,
  };
}

module.exports = {
  DOMAIN_ALIASES,
  SKILL_ALIASES,
  normalizeDomain,
  normalizeSkill,
  normalizeSkills,
  categorizeSkill,
  inferDomainFromProfile,
  normalizeParticipant,
};
