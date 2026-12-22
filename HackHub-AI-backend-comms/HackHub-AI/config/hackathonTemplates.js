// =============================================
//      HackHub AI — Canonical Hackathon Templates
// =============================================
// Source of truth for hackathon round templates and
// delivery-mode-dependent evaluation strategies.
// Enforces exact round counts, names, rubrics, and
// evaluator strategies per domain specification.
// =============================================

const HACKATHON_TEMPLATES = {
  // =============================================
  // 1. Full-stack Development — Exactly 3 Rounds
  // =============================================
  full_stack: {
    type: "full_stack",
    label: "Full-stack Development",
    description: "Complete application development spanning idea submission, project development, and deployment & technical presentation.",
    rounds: [
      {
        roundNumber: 1,
        reviewOrder: 1,
        title: "Idea Submission",
        roundType: "preliminary",
        submissionType: "presentation",
        purpose: "Understand problem statement, target users, proposed solution architecture, feasibility, innovation, and expected impact.",
        description: "Teams explain problem understanding, target user persona, solution approach, and execution roadmap.",
        submissionRequirements: {
          description: true,
          presentation: false,
          github: false,
          demo: false,
          video: false,
          instructions: "Idea summary, problem description, proposed solution, and innovation impact. Pitch deck / slides or architecture documents are optional supporting materials.",
        },
        evaluationCriteria: [
          {
            key: "problem_understanding",
            name: "Problem Understanding & Target Users",
            description: "Depth of understanding of problem domain, constraints, and target users.",
            aiPrompt: "Evaluate how clearly the team articulates the core problem, user needs, and domain context.",
            mandatory: true,
            maxScore: 25,
            passingScore: 12,
            weight: 25,
          },
          {
            key: "solution_approach",
            name: "Solution Approach & Architecture",
            description: "Clarity, novelty, and appropriateness of the proposed architectural solution.",
            aiPrompt: "Assess the viability, problem-solution alignment, and ingenuity of the proposed technical approach.",
            mandatory: false,
            maxScore: 25,
            passingScore: 0,
            weight: 25,
          },
          {
            key: "technical_reasoning",
            name: "Technical Reasoning & Stack Selection",
            description: "Technical justification, tech stack selection, and trade-off analysis.",
            aiPrompt: "Analyze the technical rationale and justification behind tech stack choices.",
            mandatory: false,
            maxScore: 25,
            passingScore: 0,
            weight: 25,
          },
          {
            key: "feasibility_impact",
            name: "Feasibility Roadmap & Expected Impact",
            description: "Execution roadmap, resource requirements, implementation feasibility, and anticipated real-world impact.",
            aiPrompt: "Assess the feasibility of delivering the solution within the hackathon timeline and its expected impact.",
            mandatory: false,
            maxScore: 25,
            passingScore: 0,
            weight: 25,
          },
        ],
      },
      {
        roundNumber: 2,
        reviewOrder: 2,
        title: "Project Development",
        roundType: "code",
        submissionType: "github",
        purpose: "Evaluate actual implementation progress, backend/frontend integration, APIs, data flow, code evidence, technical quality, and completeness.",
        description: "Inspection of repository code, architecture, backend endpoints, APIs, tests, and progress against requirements.",
        submissionRequirements: {
          description: true,
          github: true,
          presentation: false,
          demo: false,
          video: false,
          instructions: "Supported GitHub repository link containing full working code, backend/frontend integration, tests, and build instructions.",
        },
        evaluationCriteria: [
          {
            key: "implementation_quality",
            name: "Implementation Quality & Architecture",
            description: "Code architecture, modularity, error handling, clean code conventions, and API design.",
            aiPrompt: "Evaluate repository structure, code readability, error handling, and modularity.",
            mandatory: true,
            maxScore: 30,
            passingScore: 15,
            weight: 30,
          },
          {
            key: "code_correctness_tests",
            name: "Code Correctness & Tests",
            description: "Automated test suite execution, syntax correctness, and validation checks.",
            aiPrompt: "Assess test suite execution, assertion coverage, and syntax correctness.",
            mandatory: false,
            maxScore: 25,
            passingScore: 0,
            weight: 25,
          },
          {
            key: "technical_depth",
            name: "Technical Depth & Data Flow",
            description: "Algorithmic complexity, domain depth, database design, and backend engineering robustness.",
            aiPrompt: "Examine backend engineering rigor, database schema, APIs, and algorithmic complexity.",
            mandatory: false,
            maxScore: 25,
            passingScore: 0,
            weight: 25,
          },
          {
            key: "problem_alignment",
            name: "Problem Statement Alignment",
            description: "How directly the implemented codebase addresses the assigned problem requirements.",
            aiPrompt: "Verify that implemented features directly solve the assigned problem statement.",
            mandatory: false,
            maxScore: 20,
            passingScore: 0,
            weight: 20,
          },
        ],
      },
      {
        roundNumber: 3,
        reviewOrder: 3,
        title: "Deployment & Technical Presentation",
        roundType: "demo",
        submissionType: "demo",
        purpose: "Evaluate end-to-end integration, major app flows, frontend-backend connectivity, persistence, error handling, usability, and demonstrable functionality.",
        description: "Evaluation of the final working product, end-to-end connectivity, live demo or video walkthrough, and deployment evidence.",
        submissionRequirements: {
          description: true,
          video: true,
          demo: true,
          github: true,
          presentation: false,
          instructions: "Live application demo URL, video walkthrough or screen recording, and full codebase demonstrating end-to-end functionality.",
        },
        evaluationCriteria: [
          {
            key: "end_to_end_integration",
            name: "End-to-End Integration & Connectivity",
            description: "Frontend-backend connectivity, API integration, data persistence, and seamless end-to-end workflow execution.",
            aiPrompt: "Assess how well frontend components connect with backend services, database persistence, and external APIs.",
            mandatory: true,
            maxScore: 35,
            passingScore: 18,
            weight: 35,
          },
          {
            key: "usability_ux",
            name: "Usability & UX Flow",
            description: "Intuitive user workflows, navigation ease, accessibility, and cognitive load reduction.",
            aiPrompt: "Review usability, ease of navigation, clarity of user workflows, and accessibility.",
            mandatory: false,
            maxScore: 35,
            passingScore: 0,
            weight: 35,
          },
          {
            key: "demo_polish_functionality",
            name: "Demonstrable Polish & Error Handling",
            description: "Edge case handling, error recovery, responsive breakpoints, and working demonstration polish.",
            aiPrompt: "Evaluate demonstrable functional polish, graceful error handling, and demo reliability.",
            mandatory: false,
            maxScore: 30,
            passingScore: 0,
            weight: 30,
          },
        ],
      },
    ],
  },

  // =============================================
  // 2. Frontend Development — Exactly 2 Rounds
  // =============================================
  frontend: {
    type: "frontend",
    label: "Frontend Development",
    description: "Frontend-focused hackathon emphasizing idea definition and comprehensive interactive prototype evaluation.",
    rounds: [
      {
        roundNumber: 1,
        reviewOrder: 1,
        title: "Idea Submission",
        roundType: "preliminary",
        submissionType: "presentation",
        purpose: "Understand problem statement, target users, proposed user journey, design concepts, and frontend architecture.",
        description: "Teams explain problem understanding, target personas, design concept, and component architecture roadmap.",
        submissionRequirements: {
          description: true,
          presentation: false,
          github: false,
          demo: false,
          video: false,
          instructions: "Idea summary, problem domain description, proposed user journey, and innovation. Slides/documents are optional supporting materials.",
        },
        evaluationCriteria: [
          {
            key: "problem_understanding",
            name: "Problem Understanding & Target Audience",
            description: "Depth of understanding of problem domain, constraints, and target user persona.",
            aiPrompt: "Assess understanding of user pain points and clarity of the addressed challenge.",
            mandatory: true,
            maxScore: 25,
            passingScore: 12,
            weight: 25,
          },
          {
            key: "solution_concept",
            name: "UI/UX Concept & Visual Novelty",
            description: "Novelty, elegance, and aesthetic concept of the proposed frontend solution.",
            aiPrompt: "Evaluate the originality and clarity of the proposed visual and interaction concept.",
            mandatory: false,
            maxScore: 25,
            passingScore: 0,
            weight: 25,
          },
          {
            key: "user_journey_design",
            name: "User Journey & Interaction Architecture",
            description: "Navigation structure, screen flow hierarchy, and interactive workflow planning.",
            aiPrompt: "Inspect the user journey mapping, navigation flow, and interaction design.",
            mandatory: false,
            maxScore: 25,
            passingScore: 0,
            weight: 25,
          },
          {
            key: "feasibility",
            name: "Feasibility & Tech Stack Rationale",
            description: "Frontend framework selection, styling token system, and delivery feasibility.",
            aiPrompt: "Assess feasibility of delivering the prototype within the hackathon timeline.",
            mandatory: false,
            maxScore: 25,
            passingScore: 0,
            weight: 25,
          },
        ],
      },
      {
        roundNumber: 2,
        reviewOrder: 2,
        title: "Prototype Evaluation",
        roundType: "demo",
        submissionType: "demo",
        purpose: "Evaluate the actual frontend prototype: user journey completeness, navigation flow, visual hierarchy, usability, accessibility, responsive design, and demonstrable functional behavior.",
        description: "Evaluation of the interactive prototype using live URLs, demonstration videos, screenshots, or component code.",
        submissionRequirements: {
          description: true,
          demo: true,
          video: true,
          github: true,
          presentation: false,
          instructions: "Live prototype URLs, demonstration video or screenshots, and repository link showcasing complete user journeys and interaction flows.",
        },
        evaluationCriteria: [
          {
            key: "user_journey_completeness",
            name: "User Journey & Flow Completeness",
            description: "Completeness of the user journey, navigation ease, interaction flow, and clear path to completion.",
            aiPrompt: "Evaluate the end-to-end user journey across screens, navigation flow, and functional state changes.",
            mandatory: true,
            maxScore: 30,
            passingScore: 15,
            weight: 30,
          },
          {
            key: "ui_hierarchy_accessibility",
            name: "Visual Hierarchy, UI Consistency & Accessibility",
            description: "Harmonious styling, typography scale, visual balance, semantic HTML, and WCAG accessibility indicators.",
            aiPrompt: "Inspect visual hierarchy, color contrast, typography consistency, and accessibility standards.",
            mandatory: false,
            maxScore: 25,
            passingScore: 0,
            weight: 25,
          },
          {
            key: "functional_behavior_evidence",
            name: "Demonstrated Functional Behavior",
            description: "Distinguishes verified functional behavior (state transitions, API response handling) from static visual elements.",
            aiPrompt: "Evaluate demonstrated functional behavior evidenced by code or video rather than static screenshots.",
            mandatory: false,
            maxScore: 25,
            passingScore: 0,
            weight: 25,
          },
          {
            key: "prototype_polish_responsiveness",
            name: "Responsive Breakpoints & Micro-Interactions",
            description: "Fluid layout adaptation across screen sizes, micro-interactions, hover states, and edge-case handling.",
            aiPrompt: "Assess responsive breakpoints, micro-interaction polish, and edge-case rendering.",
            mandatory: false,
            maxScore: 20,
            passingScore: 0,
            weight: 20,
          },
        ],
      },
    ],
  },

  // =============================================
  // 3. Model Development — Exactly 2 Rounds
  // (Model Development & Validation combined into R2)
  // =============================================
  model: {
    type: "model",
    label: "Model Development",
    description: "AI/ML model hackathon combining problem formulation and complete model development & empirical validation.",
    rounds: [
      {
        roundNumber: 1,
        reviewOrder: 1,
        title: "Idea Submission",
        roundType: "preliminary",
        submissionType: "presentation",
        purpose: "Formulate problem statement as an ML/AI task, define target users, data strategy, and model architecture roadmap.",
        description: "Teams explain problem formulation, dataset identification, ML architecture choice, and evaluation metrics strategy.",
        submissionRequirements: {
          description: true,
          presentation: false,
          github: false,
          demo: false,
          video: false,
          instructions: "Problem formulation, proposed solution/model approach, dataset strategy, and expected impact. Slide decks or documents are optional.",
        },
        evaluationCriteria: [
          {
            key: "problem_formulation",
            name: "Problem Formulation as ML/AI Task",
            description: "Clarity of formulating the real-world challenge into an appropriate ML/AI problem statement.",
            aiPrompt: "Evaluate how well the team formalizes the domain challenge into input/output specifications and predictive tasks.",
            mandatory: true,
            maxScore: 25,
            passingScore: 12,
            weight: 25,
          },
          {
            key: "ml_approach_soundness",
            name: "ML Approach Soundness & Novelty",
            description: "Suitability and theoretical soundness of the proposed model architectures and algorithms.",
            aiPrompt: "Assess the appropriateness and technical justification of the chosen ML/AI modeling approaches.",
            mandatory: false,
            maxScore: 25,
            passingScore: 0,
            weight: 25,
          },
          {
            key: "data_strategy",
            name: "Dataset Identification & Preprocessing Plan",
            description: "Dataset coverage, quality, licensing, labeling requirements, and feature engineering strategy.",
            aiPrompt: "Inspect the dataset identification, data preprocessing roadmap, and feature engineering plan.",
            mandatory: false,
            maxScore: 25,
            passingScore: 0,
            weight: 25,
          },
          {
            key: "feasibility_impact",
            name: "Training Feasibility & Predictive Impact",
            description: "Computational feasibility of training within hackathon bounds and anticipated predictive impact.",
            aiPrompt: "Assess the feasibility of training the model within available resources and expected domain impact.",
            mandatory: false,
            maxScore: 25,
            passingScore: 0,
            weight: 25,
          },
        ],
      },
      {
        roundNumber: 2,
        reviewOrder: 2,
        title: "Model Development & Validation",
        roundType: "code",
        submissionType: "github",
        purpose: "Evaluate alignment between problem statement and ML approach, dataset suitability, preprocessing, architecture, training, validation methodology, metric validity, data leakage avoidance, and reproducibility.",
        description: "Comprehensive evaluation of model source code, training pipelines, dataset samples, validation benchmarks, and metric logs.",
        submissionRequirements: {
          description: true,
          github: true,
          presentation: false,
          demo: false,
          video: false,
          instructions: "Source code repository containing model architecture, data preprocessing pipeline, training logs, validation scripts, and evaluation metrics benchmark.",
        },
        evaluationCriteria: [
          {
            key: "model_architecture_pipeline",
            name: "Model Architecture & Pipeline Engineering",
            description: "Appropriateness of model architecture, data preprocessing, feature pipeline, and training design.",
            aiPrompt: "Analyze model architecture, feature engineering pipeline, loss function selection, and training efficiency.",
            mandatory: true,
            maxScore: 30,
            passingScore: 15,
            weight: 30,
          },
          {
            key: "validation_methodology_metrics",
            name: "Validation Methodology & Metric Validity",
            description: "Validation strategy rigor, cross-validation, metric selection, convergence loss curves, and empirical claims.",
            aiPrompt: "Inspect validation methodology, loss convergence, metric selection (accuracy, F1, AUC), and benchmark validity.",
            mandatory: false,
            maxScore: 25,
            passingScore: 0,
            weight: 25,
          },
          {
            key: "technical_validity_no_leakage",
            name: "Empirical Soundness & Data Leakage Avoidance",
            description: "Empirical soundness, avoidance of train/test data leakage, and absence of hardcoded mock outputs.",
            aiPrompt: "Check for data leakage between train/test splits, verify authentic inference code, and flag mock outputs.",
            mandatory: false,
            maxScore: 25,
            passingScore: 0,
            weight: 25,
          },
          {
            key: "reproducibility_robustness",
            name: "Reproducibility, Baseline & Robustness",
            description: "Reproducibility of results, baseline comparison, error analysis, edge cases, and honest limitations.",
            aiPrompt: "Assess experiment reproducibility, baseline comparisons, error analysis, and documented model limitations.",
            mandatory: false,
            maxScore: 20,
            passingScore: 0,
            weight: 20,
          },
        ],
      },
    ],
  },
};

/**
 * Returns the canonical template for a given hackathon type.
 */
function getTemplateForType(type) {
  const normalized = (type || "full_stack").toLowerCase();
  return HACKATHON_TEMPLATES[normalized] || HACKATHON_TEMPLATES.full_stack;
}

/**
 * Section 3 Source of Truth: Delivery Mode Overrides Default Evaluator Strategy.
 *
 * Rules:
 * - Online hackathon: All rounds default to 'ai', evaluated by configured AI agent.
 * - Offline hackathon: All rounds default to 'judge', evaluated manually by human judges.
 * - Hybrid hackathon: Round mode chosen by organizer determines evaluator:
 *   - Online round in Hybrid -> 'ai'
 *   - Offline round in Hybrid -> 'judge'
 */
function getEffectiveRoundEvaluator(hackathonDeliveryMode, roundMode) {
  const hMode = (hackathonDeliveryMode || "online").toLowerCase();
  if (hMode === "offline") {
    return "judge";
  }
  if (hMode === "online") {
    return "ai";
  }
  // Hybrid hackathon: round-level mode determines evaluator
  const rMode = (roundMode || "online").toLowerCase();
  return rMode === "offline" ? "judge" : "ai";
}

/**
 * Resolves the complete array of configured rounds for a hackathon
 * based on its domain/type, delivery mode, and optional per-round hybrid overrides.
 */
function resolveRoundsForHackathon(hackathonType, deliveryMode = "online", roundModes = {}) {
  const template = getTemplateForType(hackathonType);
  const hMode = (deliveryMode || "online").toLowerCase();

  return template.rounds.map((r) => {
    // Determine effective round-level mode
    let rMode = "online";
    if (hMode === "offline") {
      rMode = "offline";
    } else if (hMode === "hybrid") {
      // Check if organizer specified a mode for this round
      if (roundModes && (roundModes[r.roundNumber] || roundModes[String(r.roundNumber)])) {
        rMode = roundModes[r.roundNumber] || roundModes[String(r.roundNumber)];
      } else {
        // Default in hybrid: Round 1 online, can be customized
        rMode = "online";
      }
    }

    const effectiveEvaluator = getEffectiveRoundEvaluator(hMode, rMode);

    return {
      roundNumber: r.roundNumber,
      reviewOrder: r.reviewOrder || r.roundNumber,
      title: r.title,
      roundType: r.roundType,
      submissionType: r.submissionType,
      purpose: r.purpose,
      description: r.description,
      roundMode: rMode,
      evaluatorType: effectiveEvaluator,
      submissionRequirements: { ...r.submissionRequirements },
      evaluationCriteria: r.evaluationCriteria.map((c) => ({ ...c })),
    };
  });
}

/**
 * Normalizes legacy Full-stack round display titles without mutating AI/ML ("model")
 * hackathons or overwriting custom organizer titles.
 */
function normalizeRoundDisplayTitle(title, roundNumber, hackathonType = "full_stack") {
  const raw = String(title || "").trim();
  const hType = String(hackathonType || "full_stack").toLowerCase();
  if (hType === "model") return raw;
  const num = Number(roundNumber || 0);
  if (num === 2 && raw === "Model Development") return "Project Development";
  if (num === 3 && raw === "Full-stack Integration & Final Demo") return "Deployment & Technical Presentation";
  return raw;
}

module.exports = {
  HACKATHON_TEMPLATES,
  getTemplateForType,
  getEffectiveRoundEvaluator,
  resolveRoundsForHackathon,
  normalizeRoundDisplayTitle,
};
