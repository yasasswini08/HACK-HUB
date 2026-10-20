// =============================================
//      HackHub AI — 100 Curated Problem Presets
// =============================================
// Platform-wide curated problem statements distributed across 10 domains:
//   - Artificial Intelligence and Machine Learning: 20
//   - Web and Mobile Development: 15
//   - Cybersecurity: 10
//   - Healthcare and MedTech: 10
//   - FinTech: 10
//   - Agriculture and Sustainability: 10
//   - Smart Cities and IoT: 10
//   - Education and Accessibility: 5
//   - Blockchain and Web3: 5
//   - Open Innovation and Other: 5
// Total: 100 curated presets
// =============================================

const curatedProblems = [
  {
    "presetKey": "preset_ai-ml_01",
    "code": "AI-ML-01",
    "title": "Autonomous Code Vulnerability Detector and Auto-Fixer",
    "summary": "An automated static and semantic analysis agent that scans source code repositories for security vulnerabilities and generates verifiable patches.",
    "description": "An automated static and semantic analysis agent that scans source code repositories for security vulnerabilities and generates verifiable patches.\n\nProblem Context & Motivation:\nModern development moves faster than manual security reviews, leading to critical CVEs reaching production environments.\n\nObjectives:\n- Parse multi-language ASTs to identify common vulnerability patterns (CWE top 25).\n- Synthesize safe, backward-compatible code patches using semantic AI.\n- Generate regression test cases proving the vulnerability is resolved without side effects.\n\nFunctional Requirements:\n- Repository webhook listener for automated pull request scanning.\n- Explainable vulnerability report with severity ratings (CVSS).\n- Automated branch and pull request generation containing the proposed fix.\n- Interactive dashboard for developers to approve, reject, or customize generated patches.\n\nConstraints:\nMust complete analysis on repositories up to 50k LOC within 3 minutes; zero credential leakage.\n\nExpected Deliverables:\nA functional CLI and web agent that analyzes pull requests, flags vulnerabilities, and provides ready-to-merge patches.",
    "domain": "Artificial Intelligence and Machine Learning",
    "category": "Artificial Intelligence and Machine Learning",
    "difficulty": "hard",
    "requiredSkills": [
      "Python",
      "AST Parsing",
      "LLMs",
      "Static Analysis",
      "Git"
    ],
    "tags": [
      "AI",
      "DevSecOps",
      "Automation",
      "Security"
    ],
    "targetAudience": "Software engineering and security teams",
    "motivation": "Modern development moves faster than manual security reviews, leading to critical CVEs reaching production environments.",
    "objectives": [
      "Parse multi-language ASTs to identify common vulnerability patterns (CWE top 25).",
      "Synthesize safe, backward-compatible code patches using semantic AI.",
      "Generate regression test cases proving the vulnerability is resolved without side effects."
    ],
    "functionalRequirements": [
      "Repository webhook listener for automated pull request scanning.",
      "Explainable vulnerability report with severity ratings (CVSS).",
      "Automated branch and pull request generation containing the proposed fix.",
      "Interactive dashboard for developers to approve, reject, or customize generated patches."
    ],
    "constraints": "Must complete analysis on repositories up to 50k LOC within 3 minutes; zero credential leakage.",
    "expectedOutcome": "A functional CLI and web agent that analyzes pull requests, flags vulnerabilities, and provides ready-to-merge patches.",
    "acceptanceCriteria": [
      "Correctly detects SQL injection, XSS, and buffer overflows in sample benchmark repos.",
      "Fix passes pre-existing unit test suites without breaking changes.",
      "Execution completes under 180 seconds."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Detection Accuracy",
        "weight": 35,
        "description": "Precision and recall on standard CWE benchmark test sets."
      },
      {
        "criterion": "Patch Quality",
        "weight": 35,
        "description": "Correctness, idiomatic style, and safety of synthesized code patches."
      },
      {
        "criterion": "User Experience & Integration",
        "weight": 30,
        "description": "Seamlessness of PR reviews and CLI interface."
      }
    ],
    "recommendedTechnologies": [
      "FastAPI",
      "Tree-sitter",
      "Ollama / OpenAI API",
      "Docker",
      "Pytest"
    ],
    "estimatedScope": "36-48 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_ai-ml_02",
    "code": "AI-ML-02",
    "title": "Multimodal Medical Imaging Triaging & Differential Diagnosis",
    "summary": "A clinical decision support tool that combines radiology images (X-rays, CT scans) with EHR clinical notes to prioritize urgent trauma cases.",
    "description": "A clinical decision support tool that combines radiology images (X-rays, CT scans) with EHR clinical notes to prioritize urgent trauma cases.\n\nProblem Context & Motivation:\nEmergency radiology departments suffer from severe backlogs where critical acute findings get delayed in queue.\n\nObjectives:\n- Ingest and normalize standard DICOM radiograph images.\n- Extract clinical indicators and urgency signals from unstructured patient intake notes.\n- Produce a calibrated urgency risk score with visual heatmap localization (Grad-CAM).\n\nFunctional Requirements:\n- DICOM viewer integration with abnormality bounding boxes.\n- Triage queue sorting cases by acute urgency (pneumothorax, intracranial hemorrhage).\n- Structured radiologist summary with confidence score.\n\nConstraints:\nStrict HIPAA-compliant local execution; processing time under 10 seconds per scan.\n\nExpected Deliverables:\nInteractive web dashboard with real-time DICOM triage queue and explainable visual attention maps.",
    "domain": "Artificial Intelligence and Machine Learning",
    "category": "Artificial Intelligence and Machine Learning",
    "difficulty": "hard",
    "requiredSkills": [
      "PyTorch",
      "Computer Vision",
      "BioBERT",
      "DICOM",
      "FastAPI"
    ],
    "tags": [
      "Healthcare",
      "Computer Vision",
      "NLP",
      "Triaging"
    ],
    "targetAudience": "Emergency room radiologists and triage nurses",
    "motivation": "Emergency radiology departments suffer from severe backlogs where critical acute findings get delayed in queue.",
    "objectives": [
      "Ingest and normalize standard DICOM radiograph images.",
      "Extract clinical indicators and urgency signals from unstructured patient intake notes.",
      "Produce a calibrated urgency risk score with visual heatmap localization (Grad-CAM)."
    ],
    "functionalRequirements": [
      "DICOM viewer integration with abnormality bounding boxes.",
      "Triage queue sorting cases by acute urgency (pneumothorax, intracranial hemorrhage).",
      "Structured radiologist summary with confidence score."
    ],
    "constraints": "Strict HIPAA-compliant local execution; processing time under 10 seconds per scan.",
    "expectedOutcome": "Interactive web dashboard with real-time DICOM triage queue and explainable visual attention maps.",
    "acceptanceCriteria": [
      "AUC > 0.88 on acute abnormality detection benchmark.",
      "Visual explanation identifies correct anatomical anomaly quadrant."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Clinical Triaging Precision",
        "weight": 40,
        "description": "Accuracy in identifying critical life-threatening conditions."
      },
      {
        "criterion": "Explainability & Interpretability",
        "weight": 35,
        "description": "Quality of Grad-CAM heatmaps and clinical note rationale."
      },
      {
        "criterion": "System Latency & Usability",
        "weight": 25,
        "description": "Fast image processing and intuitive radiologist review UI."
      }
    ],
    "recommendedTechnologies": [
      "PyTorch",
      "TorchVision",
      "HuggingFace",
      "React-Cornerstone",
      "FastAPI"
    ],
    "estimatedScope": "48 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_ai-ml_03",
    "code": "AI-ML-03",
    "title": "Real-Time Acoustic Wildlife Monitoring and Poaching Prevention",
    "summary": "Edge audio classification system deployed on low-power sensor nodes to detect gunshots, chainsaws, and endangered species vocalizations.",
    "description": "Edge audio classification system deployed on low-power sensor nodes to detect gunshots, chainsaws, and endangered species vocalizations.\n\nProblem Context & Motivation:\nIllegal logging and poaching threaten global biodiversity in remote reserves where human patrolling is scarce.\n\nObjectives:\n- Transform continuous audio feeds into mel-spectrograms on micro-controllers.\n- Differentiate between natural forest noise and anthropogenic threats (chainsaws, rifle shots).\n- Transmit low-bandwidth telemetry alerts via satellite or LoRaWAN to ranger bases.\n\nFunctional Requirements:\n- Acoustic classification pipeline with low false alarm rate (< 2%).\n- Geographic map dashboard plotting sensor nodes and real-time threat alerts.\n- Audio snippet playback and confidence waveform visualization.\n\nConstraints:\nEnergy consumption must enable solar-battery continuous operation; audio model under 15MB.\n\nExpected Deliverables:\nSimulated hardware edge client and central ranger command center dashboard.",
    "domain": "Artificial Intelligence and Machine Learning",
    "category": "Artificial Intelligence and Machine Learning",
    "difficulty": "medium",
    "requiredSkills": [
      "TensorFlow Lite",
      "Audio Processing",
      "Spectrograms",
      "Edge AI",
      "IoT"
    ],
    "tags": [
      "Conservation",
      "Audio Classification",
      "Edge AI",
      "Sustainability"
    ],
    "targetAudience": "National park rangers and conservation NGOs",
    "motivation": "Illegal logging and poaching threaten global biodiversity in remote reserves where human patrolling is scarce.",
    "objectives": [
      "Transform continuous audio feeds into mel-spectrograms on micro-controllers.",
      "Differentiate between natural forest noise and anthropogenic threats (chainsaws, rifle shots).",
      "Transmit low-bandwidth telemetry alerts via satellite or LoRaWAN to ranger bases."
    ],
    "functionalRequirements": [
      "Acoustic classification pipeline with low false alarm rate (< 2%).",
      "Geographic map dashboard plotting sensor nodes and real-time threat alerts.",
      "Audio snippet playback and confidence waveform visualization."
    ],
    "constraints": "Energy consumption must enable solar-battery continuous operation; audio model under 15MB.",
    "expectedOutcome": "Simulated hardware edge client and central ranger command center dashboard.",
    "acceptanceCriteria": [
      "Detects chainsaw and gunshot audio samples with > 90% accuracy in noisy environmental audio."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Audio Classification Robustness",
        "weight": 40,
        "description": "Resilience against wind, rain, and animal vocalization background noise."
      },
      {
        "criterion": "Edge Optimization",
        "weight": 30,
        "description": "Compact model size and low CPU/memory footprint."
      },
      {
        "criterion": "Ranger Dashboard & Alerting",
        "weight": 30,
        "description": "Interactive map, telemetry logging, and urgent notification speed."
      }
    ],
    "recommendedTechnologies": [
      "Librosa",
      "TensorFlow Lite",
      "Leaflet",
      "Node.js",
      "WebSockets"
    ],
    "estimatedScope": "36 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_ai-ml_04",
    "code": "AI-ML-04",
    "title": "Adaptive Conversational AI for Low-Resource Regional Dialects",
    "summary": "A voice and text conversational agent tailored for underserved dialects and vernacular languages without extensive labeled corpora.",
    "description": "A voice and text conversational agent tailored for underserved dialects and vernacular languages without extensive labeled corpora.\n\nProblem Context & Motivation:\nMost conversational AI assistants only support major global languages, leaving billions excluded from digital literacy and services.\n\nObjectives:\n- Leverage cross-lingual phoneme transfer to transcribe regional accents and dialects.\n- Provide contextual intent parsing for essential services (government schemes, agriculture advice).\n- Support voice-in, voice-out interactions with natural synthesized audio.\n\nFunctional Requirements:\n- Browser speech recording and streaming transcription.\n- Intent classification with few-shot adaptation for local vocabulary.\n- Bilingual fallback when technical terms require translation.\n\nConstraints:\nOperates with under 50 hours of target dialect training data.\n\nExpected Deliverables:\nInteractive voice portal demonstrating seamless comprehension of regional colloquialisms.",
    "domain": "Artificial Intelligence and Machine Learning",
    "category": "Artificial Intelligence and Machine Learning",
    "difficulty": "hard",
    "requiredSkills": [
      "NLP",
      "Wav2Vec",
      "Cross-Lingual Transfer",
      "Few-Shot Learning",
      "FastAPI"
    ],
    "tags": [
      "NLP",
      "Accessibility",
      "Multilingual",
      "Social Good"
    ],
    "targetAudience": "Rural communities, public service desks, micro-finance borrowers",
    "motivation": "Most conversational AI assistants only support major global languages, leaving billions excluded from digital literacy and services.",
    "objectives": [
      "Leverage cross-lingual phoneme transfer to transcribe regional accents and dialects.",
      "Provide contextual intent parsing for essential services (government schemes, agriculture advice).",
      "Support voice-in, voice-out interactions with natural synthesized audio."
    ],
    "functionalRequirements": [
      "Browser speech recording and streaming transcription.",
      "Intent classification with few-shot adaptation for local vocabulary.",
      "Bilingual fallback when technical terms require translation."
    ],
    "constraints": "Operates with under 50 hours of target dialect training data.",
    "expectedOutcome": "Interactive voice portal demonstrating seamless comprehension of regional colloquialisms.",
    "acceptanceCriteria": [
      "Word error rate (WER) significantly lower than standard commercial speech APIs on target dialect."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Dialect Comprehension",
        "weight": 40,
        "description": "Handling of colloquial phrasing and phonetic variations."
      },
      {
        "criterion": "Voice User Experience",
        "weight": 35,
        "description": "Latency, voice naturalness, and audio streaming smoothness."
      },
      {
        "criterion": "Social Impact & Utility",
        "weight": 25,
        "description": "Practical applicability to rural services."
      }
    ],
    "recommendedTechnologies": [
      "Whisper fine-tuning",
      "FastAPI",
      "React",
      "Web Audio API"
    ],
    "estimatedScope": "48 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_ai-ml_05",
    "code": "AI-ML-05",
    "title": "Real-Time Deepfake Video and Audio Stream Verifier",
    "summary": "A browser extension and API service that detects synthetic facial manipulation and voice cloning in live video streams.",
    "description": "A browser extension and API service that detects synthetic facial manipulation and voice cloning in live video streams.\n\nProblem Context & Motivation:\nSophisticated generative video and voice cloning tools are weaponized for financial fraud and disinformation campaigns.\n\nObjectives:\n- Detect spatial and temporal inconsistencies in facial landmarks and eye blinks.\n- Identify spectral artifacts characteristic of neural vocoders in speech tracks.\n- Output an instant authenticity confidence score with highlighted artifact zones.\n\nFunctional Requirements:\n- Live stream video capture and frame buffer analysis.\n- Simultaneous visual and vocal anomaly detection.\n- Auditable report with evidence frames and confidence breakdown.\n\nConstraints:\nLatency < 500ms per 30-frame window to support real-time calls.\n\nExpected Deliverables:\nA web application that takes video input and displays live trust scores with biometric anomaly overlays.",
    "domain": "Artificial Intelligence and Machine Learning",
    "category": "Artificial Intelligence and Machine Learning",
    "difficulty": "hard",
    "requiredSkills": [
      "OpenCV",
      "Temporal CNNs",
      "Audio Biometrics",
      "WebRTC",
      "TensorFlow"
    ],
    "tags": [
      "Cybersecurity",
      "Deepfake",
      "Computer Vision",
      "Trust & Safety"
    ],
    "targetAudience": "Journalists, remote identity verification agents, video conference users",
    "motivation": "Sophisticated generative video and voice cloning tools are weaponized for financial fraud and disinformation campaigns.",
    "objectives": [
      "Detect spatial and temporal inconsistencies in facial landmarks and eye blinks.",
      "Identify spectral artifacts characteristic of neural vocoders in speech tracks.",
      "Output an instant authenticity confidence score with highlighted artifact zones."
    ],
    "functionalRequirements": [
      "Live stream video capture and frame buffer analysis.",
      "Simultaneous visual and vocal anomaly detection.",
      "Auditable report with evidence frames and confidence breakdown."
    ],
    "constraints": "Latency < 500ms per 30-frame window to support real-time calls.",
    "expectedOutcome": "A web application that takes video input and displays live trust scores with biometric anomaly overlays.",
    "acceptanceCriteria": [
      "Accurately flags face-swap and lip-sync deepfakes while passing authentic human video."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Detection Precision",
        "weight": 40,
        "description": "High detection rate with minimal false positives on genuine video."
      },
      {
        "criterion": "Real-Time Latency",
        "weight": 35,
        "description": "Processing throughput suitable for live stream verification."
      },
      {
        "criterion": "Forensic Evidence Quality",
        "weight": 25,
        "description": "Clear explanation of detected artifacts."
      }
    ],
    "recommendedTechnologies": [
      "OpenCV",
      "MediaPipe",
      "TensorFlow",
      "React",
      "WebRTC"
    ],
    "estimatedScope": "48 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_ai-ml_06",
    "code": "AI-ML-06",
    "title": "Synthetic Data Generator with Differential Privacy Guarantees",
    "summary": "A tabular and relational synthetic data generator that preserves statistical distributions while mathematically ensuring differential privacy.",
    "description": "A tabular and relational synthetic data generator that preserves statistical distributions while mathematically ensuring differential privacy.\n\nProblem Context & Motivation:\nStrict privacy regulations (GDPR, HIPAA) prevent organizations from sharing vital research data without privacy risks.\n\nObjectives:\n- Train generative models (e.g. DP-CTGAN) with configurable epsilon privacy budgets.\n- Preserve column correlations, conditional distributions, and domain constraints.\n- Produce automated privacy leakage audits and distributional fidelity reports.\n\nFunctional Requirements:\n- CSV upload with automatic data type and foreign key relationship inference.\n- Privacy budget selector with interactive epsilon vs. fidelity trade-off curves.\n- Side-by-side comparison charts of original vs. synthetic distributions.\n\nConstraints:\nEpsilon <= 1.0; no record inversion vulnerability.\n\nExpected Deliverables:\nWeb application where users upload sensitive CSVs and download privacy-certified synthetic datasets.",
    "domain": "Artificial Intelligence and Machine Learning",
    "category": "Artificial Intelligence and Machine Learning",
    "difficulty": "hard",
    "requiredSkills": [
      "Differential Privacy",
      "CTGAN",
      "Statistical Modeling",
      "Python",
      "Data Science"
    ],
    "tags": [
      "Privacy",
      "Data Science",
      "Synthetic Data",
      "Compliance"
    ],
    "targetAudience": "Healthcare and financial data scientists sharing datasets with external partners",
    "motivation": "Strict privacy regulations (GDPR, HIPAA) prevent organizations from sharing vital research data without privacy risks.",
    "objectives": [
      "Train generative models (e.g. DP-CTGAN) with configurable epsilon privacy budgets.",
      "Preserve column correlations, conditional distributions, and domain constraints.",
      "Produce automated privacy leakage audits and distributional fidelity reports."
    ],
    "functionalRequirements": [
      "CSV upload with automatic data type and foreign key relationship inference.",
      "Privacy budget selector with interactive epsilon vs. fidelity trade-off curves.",
      "Side-by-side comparison charts of original vs. synthetic distributions."
    ],
    "constraints": "Epsilon <= 1.0; no record inversion vulnerability.",
    "expectedOutcome": "Web application where users upload sensitive CSVs and download privacy-certified synthetic datasets.",
    "acceptanceCriteria": [
      "Statistical similarity score > 85% while passing membership inference attack tests."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Privacy Guarantee Rigor",
        "weight": 40,
        "description": "Mathematical adherence to differential privacy mechanisms."
      },
      {
        "criterion": "Statistical Utility Preservation",
        "weight": 35,
        "description": "How well downstream ML models perform on synthetic data."
      },
      {
        "criterion": "Tooling & Usability",
        "weight": 25,
        "description": "Clarity of privacy budget visualizers and reports."
      }
    ],
    "recommendedTechnologies": [
      "Diffprivlib",
      "SDV / CTGAN",
      "Pandas",
      "Streamlit / React",
      "FastAPI"
    ],
    "estimatedScope": "36 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_ai-ml_07",
    "code": "AI-ML-07",
    "title": "Personalized Adaptive Learning Tutor with Dynamic Concept Mapping",
    "summary": "An intelligent tutoring system that constructs personalized knowledge graphs of student mastery and dynamically adapts pedagogy.",
    "description": "An intelligent tutoring system that constructs personalized knowledge graphs of student mastery and dynamically adapts pedagogy.\n\nProblem Context & Motivation:\nOne-size-fits-all education leaves struggling students behind and fails to challenge advanced learners.\n\nObjectives:\n- Model curriculum competencies as a directed acyclic graph of prerequisite concepts.\n- Infer student mastery state using Bayesian Knowledge Tracing from diagnostic quizzes.\n- Generate personalized explanations and targeted practice questions targeting specific root gaps.\n\nFunctional Requirements:\n- Interactive concept mastery tree showing green/amber/red proficiencies.\n- Real-time diagnostic assessment generator that pinpoints missing prerequisite knowledge.\n- AI tutor chat interface that adjusts scaffolding based on student frustration.\n\nConstraints:\nMust provide accurate diagnostic recommendations in under 5 diagnostic questions.\n\nExpected Deliverables:\nInteractive learning platform with live knowledge graph and adaptive question recommendation engine.",
    "domain": "Artificial Intelligence and Machine Learning",
    "category": "Artificial Intelligence and Machine Learning",
    "difficulty": "medium",
    "requiredSkills": [
      "Knowledge Graphs",
      "NLP",
      "Bayesian Knowledge Tracing",
      "React",
      "Python"
    ],
    "tags": [
      "EdTech",
      "Knowledge Graphs",
      "Adaptive Learning",
      "AI"
    ],
    "targetAudience": "Students self-studying complex STEM subjects and educators tracking mastery gaps",
    "motivation": "One-size-fits-all education leaves struggling students behind and fails to challenge advanced learners.",
    "objectives": [
      "Model curriculum competencies as a directed acyclic graph of prerequisite concepts.",
      "Infer student mastery state using Bayesian Knowledge Tracing from diagnostic quizzes.",
      "Generate personalized explanations and targeted practice questions targeting specific root gaps."
    ],
    "functionalRequirements": [
      "Interactive concept mastery tree showing green/amber/red proficiencies.",
      "Real-time diagnostic assessment generator that pinpoints missing prerequisite knowledge.",
      "AI tutor chat interface that adjusts scaffolding based on student frustration."
    ],
    "constraints": "Must provide accurate diagnostic recommendations in under 5 diagnostic questions.",
    "expectedOutcome": "Interactive learning platform with live knowledge graph and adaptive question recommendation engine.",
    "acceptanceCriteria": [
      "Correctly diagnoses simulated student learning blockers based on quiz answers."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Pedagogical Intelligence",
        "weight": 40,
        "description": "Accuracy of prerequisite gap diagnosis and difficulty calibration."
      },
      {
        "criterion": "Knowledge Graph Visualization",
        "weight": 30,
        "description": "Interactive graph rendering and clarity of progression paths."
      },
      {
        "criterion": "Assessment Quality",
        "weight": 30,
        "description": "Quality and relevance of dynamically generated quiz problems."
      }
    ],
    "recommendedTechnologies": [
      "Neo4j / NetworkX",
      "FastAPI",
      "React Flow",
      "LangChain"
    ],
    "estimatedScope": "36 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_ai-ml_08",
    "code": "AI-ML-08",
    "title": "Autonomous Drone Path Optimization for Disaster Search & Rescue",
    "summary": "Multi-agent reinforcement learning algorithm and simulator for a swarm of search drones covering terrain after natural disasters.",
    "description": "Multi-agent reinforcement learning algorithm and simulator for a swarm of search drones covering terrain after natural disasters.\n\nProblem Context & Motivation:\nCritical first 72 hours of disaster response are lost navigating impassable terrain without coordinated aerial surveillance.\n\nObjectives:\n- Model multi-drone energy limits, comms range, and collision avoidance.\n- Optimize spatial coverage of high-probability survivor areas using heatmaps.\n- Re-route dynamically when a drone discovers survivors or encounters obstacles.\n\nFunctional Requirements:\n- 3D disaster terrain simulator with variable elevation and weather conditions.\n- Swarm coordination engine with decentralized consensus communication.\n- Telemetry dashboard tracking battery life, area explored %, and survivor alerts.\n\nConstraints:\nAlgorithm must compute optimal paths for 5+ drones within 2 seconds.\n\nExpected Deliverables:\nInteractive 3D simulator demonstrating multi-drone collaborative search pattern efficiency.",
    "domain": "Artificial Intelligence and Machine Learning",
    "category": "Artificial Intelligence and Machine Learning",
    "difficulty": "hard",
    "requiredSkills": [
      "Reinforcement Learning",
      "Gymnasium",
      "Path Planning",
      "Three.js",
      "Python"
    ],
    "tags": [
      "Robotics",
      "Disaster Response",
      "Multi-Agent AI",
      "Simulation"
    ],
    "targetAudience": "Search and rescue incident commanders and emergency services",
    "motivation": "Critical first 72 hours of disaster response are lost navigating impassable terrain without coordinated aerial surveillance.",
    "objectives": [
      "Model multi-drone energy limits, comms range, and collision avoidance.",
      "Optimize spatial coverage of high-probability survivor areas using heatmaps.",
      "Re-route dynamically when a drone discovers survivors or encounters obstacles."
    ],
    "functionalRequirements": [
      "3D disaster terrain simulator with variable elevation and weather conditions.",
      "Swarm coordination engine with decentralized consensus communication.",
      "Telemetry dashboard tracking battery life, area explored %, and survivor alerts."
    ],
    "constraints": "Algorithm must compute optimal paths for 5+ drones within 2 seconds.",
    "expectedOutcome": "Interactive 3D simulator demonstrating multi-drone collaborative search pattern efficiency.",
    "acceptanceCriteria": [
      "Swarm completes 95% area coverage 40% faster than naive raster scan patterns."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Algorithm Optimization",
        "weight": 45,
        "description": "Coverage efficiency, energy preservation, and obstacle avoidance."
      },
      {
        "criterion": "Simulation Realism",
        "weight": 30,
        "description": "Physical constraints, wind, and communication radius modeling."
      },
      {
        "criterion": "Command Interface",
        "weight": 25,
        "description": "Clarity of situational map and survivor discovery telemetry."
      }
    ],
    "recommendedTechnologies": [
      "Python",
      "PyBullet / Custom Gym",
      "FastAPI",
      "Three.js / WebGL"
    ],
    "estimatedScope": "48 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_ai-ml_09",
    "code": "AI-ML-09",
    "title": "Financial Market Regime-Shift Detection & Anomaly Forecasting",
    "summary": "An unsupervised temporal deep learning engine that identifies structural macroeconomic regime transitions and asset volatility spikes.",
    "description": "An unsupervised temporal deep learning engine that identifies structural macroeconomic regime transitions and asset volatility spikes.\n\nProblem Context & Motivation:\nFinancial models calibrated on bull markets catastrophically fail when market volatility regimes abruptly shift.\n\nObjectives:\n- Cluster multivariate market feeds (equities, yields, commodities, sentiment) into discrete regimes.\n- Detect early warning signals of liquidity evaporation and tail-risk volatility.\n- Provide stress-test scenario simulations for custom investment portfolios.\n\nFunctional Requirements:\n- Time-series ingestion and decomposition pipeline.\n- Interactive probability chart of current market regime (Bullish, High Volatility, Stagnant, Crash).\n- Portfolio stress test calculation estimating Value at Risk (VaR) under detected regime.\n\nConstraints:\nZero look-ahead data leakage in model evaluation.\n\nExpected Deliverables:\nWeb application featuring backtested regime timeline, live market gauges, and risk simulation.",
    "domain": "Artificial Intelligence and Machine Learning",
    "category": "Artificial Intelligence and Machine Learning",
    "difficulty": "hard",
    "requiredSkills": [
      "Time Series",
      "Transformers",
      "Hidden Markov Models",
      "Pandas",
      "FastAPI"
    ],
    "tags": [
      "FinTech",
      "Time Series",
      "Quantitative AI",
      "Risk Management"
    ],
    "targetAudience": "Portfolio risk managers and algorithmic trading developers",
    "motivation": "Financial models calibrated on bull markets catastrophically fail when market volatility regimes abruptly shift.",
    "objectives": [
      "Cluster multivariate market feeds (equities, yields, commodities, sentiment) into discrete regimes.",
      "Detect early warning signals of liquidity evaporation and tail-risk volatility.",
      "Provide stress-test scenario simulations for custom investment portfolios."
    ],
    "functionalRequirements": [
      "Time-series ingestion and decomposition pipeline.",
      "Interactive probability chart of current market regime (Bullish, High Volatility, Stagnant, Crash).",
      "Portfolio stress test calculation estimating Value at Risk (VaR) under detected regime."
    ],
    "constraints": "Zero look-ahead data leakage in model evaluation.",
    "expectedOutcome": "Web application featuring backtested regime timeline, live market gauges, and risk simulation.",
    "acceptanceCriteria": [
      "Successfully identifies historical 2008 and 2020 market regime shifts weeks in advance."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Statistical Rigor",
        "weight": 40,
        "description": "Methodological soundness and absence of look-ahead bias."
      },
      {
        "criterion": "Predictive Timeliness",
        "weight": 35,
        "description": "Early detection of transition boundaries without excessive false alarms."
      },
      {
        "criterion": "Risk Dashboard",
        "weight": 25,
        "description": "Actionable visualization of stress testing and regime probabilities."
      }
    ],
    "recommendedTechnologies": [
      "PyTorch",
      "Statsmodels",
      "Plotly",
      "FastAPI",
      "React"
    ],
    "estimatedScope": "36 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_ai-ml_10",
    "code": "AI-ML-10",
    "title": "On-Device TinyML Gesture Recognition for Hands-Free Industrial Control",
    "summary": "Ultra-compact embedded machine learning model for microcontrollers recognizing micro-hand gestures in hazardous chemical environments.",
    "description": "Ultra-compact embedded machine learning model for microcontrollers recognizing micro-hand gestures in hazardous chemical environments.\n\nProblem Context & Motivation:\nWorkers wearing bulky hazmat suits cannot use touchscreens or keyboards, risking contamination and operation delays.\n\nObjectives:\n- Capture 6-axis accelerometer/gyroscope gesture data.\n- Quantize a compact 1D CNN to 8-bit integers fitting under 64KB RAM.\n- Deliver sub-100ms gesture classification with > 95% accuracy.\n\nFunctional Requirements:\n- Dataset recording and annotation utility for customized operator gestures.\n- Model quantization pipeline with memory profiling.\n- Real-time visual emulator demonstrating equipment activation on recognized gestures.\n\nConstraints:\nPeak model RAM footprint < 40KB, Flash < 100KB; runs on simulated Arm Cortex-M4.\n\nExpected Deliverables:\nEnd-to-end TinyML pipeline with sensor recording tool and live interactive simulator.",
    "domain": "Artificial Intelligence and Machine Learning",
    "category": "Artificial Intelligence and Machine Learning",
    "difficulty": "hard",
    "requiredSkills": [
      "TinyML",
      "C++",
      "TensorFlow Lite Micro",
      "IMU Sensors",
      "Embedded"
    ],
    "tags": [
      "IoT",
      "TinyML",
      "Hardware",
      "Workplace Safety"
    ],
    "targetAudience": "Chemical plant operators and sterile manufacturing personnel",
    "motivation": "Workers wearing bulky hazmat suits cannot use touchscreens or keyboards, risking contamination and operation delays.",
    "objectives": [
      "Capture 6-axis accelerometer/gyroscope gesture data.",
      "Quantize a compact 1D CNN to 8-bit integers fitting under 64KB RAM.",
      "Deliver sub-100ms gesture classification with > 95% accuracy."
    ],
    "functionalRequirements": [
      "Dataset recording and annotation utility for customized operator gestures.",
      "Model quantization pipeline with memory profiling.",
      "Real-time visual emulator demonstrating equipment activation on recognized gestures."
    ],
    "constraints": "Peak model RAM footprint < 40KB, Flash < 100KB; runs on simulated Arm Cortex-M4.",
    "expectedOutcome": "End-to-end TinyML pipeline with sensor recording tool and live interactive simulator.",
    "acceptanceCriteria": [
      "Classifies 5 distinct industrial control gestures with zero false triggers during ambient motion."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Embedded Optimization",
        "weight": 40,
        "description": "Adherence to extreme RAM/Flash hardware constraints."
      },
      {
        "criterion": "Gesture Classification Accuracy",
        "weight": 35,
        "description": "Distinguishing intentional gestures from incidental arm movement."
      },
      {
        "criterion": "Tooling & Emulation",
        "weight": 25,
        "description": "Simulated hardware interface and latency profiling."
      }
    ],
    "recommendedTechnologies": [
      "TensorFlow Lite for Microcontrollers",
      "Python",
      "Wasm / WebSerial",
      "C++"
    ],
    "estimatedScope": "48 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_ai-ml_11",
    "code": "AI-ML-11",
    "title": "Legal Contract Analyzer & Compliance Risk Extraction Engine",
    "summary": "An intelligent legal document auditor that identifies indemnification liabilities, non-standard clauses, and regulatory non-compliance.",
    "description": "An intelligent legal document auditor that identifies indemnification liabilities, non-standard clauses, and regulatory non-compliance.\n\nProblem Context & Motivation:\nProcurement teams spend hundreds of hours reviewing boilerplate contracts, often missing hidden auto-renewal and liability traps.\n\nObjectives:\n- Segment dense legal agreements (NDAs, MSAs, SLAs) into standard clause hierarchies.\n- Flag high-risk deviations against company standard playbooks.\n- Suggest balanced counter-clause redline revisions with plain-English rationales.\n\nFunctional Requirements:\n- PDF/DOCX contract upload with preserved layout formatting.\n- Color-coded risk heat map highlighting problematic paragraphs.\n- Side-by-side redline editor with one-click revision export.\n\nConstraints:\nZero retention of private customer contract data on external model servers.\n\nExpected Deliverables:\nDocument review portal that processes contracts, highlights risk clauses, and exports redline diffs.",
    "domain": "Artificial Intelligence and Machine Learning",
    "category": "Artificial Intelligence and Machine Learning",
    "difficulty": "medium",
    "requiredSkills": [
      "NLP",
      "Information Extraction",
      "RAG",
      "Python",
      "React"
    ],
    "tags": [
      "LegalTech",
      "NLP",
      "Risk Management",
      "Compliance"
    ],
    "targetAudience": "In-house corporate legal counsels and procurement teams",
    "motivation": "Procurement teams spend hundreds of hours reviewing boilerplate contracts, often missing hidden auto-renewal and liability traps.",
    "objectives": [
      "Segment dense legal agreements (NDAs, MSAs, SLAs) into standard clause hierarchies.",
      "Flag high-risk deviations against company standard playbooks.",
      "Suggest balanced counter-clause redline revisions with plain-English rationales."
    ],
    "functionalRequirements": [
      "PDF/DOCX contract upload with preserved layout formatting.",
      "Color-coded risk heat map highlighting problematic paragraphs.",
      "Side-by-side redline editor with one-click revision export."
    ],
    "constraints": "Zero retention of private customer contract data on external model servers.",
    "expectedOutcome": "Document review portal that processes contracts, highlights risk clauses, and exports redline diffs.",
    "acceptanceCriteria": [
      "Correctly extracts liability caps, termination windows, and jurisdiction clauses with > 90% F1."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Legal Risk Extraction Precision",
        "weight": 40,
        "description": "Accuracy in identifying nuanced contractual liabilities."
      },
      {
        "criterion": "Redline Suggestion Quality",
        "weight": 35,
        "description": "Balanced counter-proposals that align with corporate standards."
      },
      {
        "criterion": "Document UI & Export",
        "weight": 25,
        "description": "Intuitive side-by-side comparison and export formatting."
      }
    ],
    "recommendedTechnologies": [
      "FastAPI",
      "LangChain / LlamaIndex",
      "Spacy",
      "React",
      "PDF.js"
    ],
    "estimatedScope": "36 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_ai-ml_12",
    "code": "AI-ML-12",
    "title": "Intelligent Supply Chain Disruption Predictor using News & Weather",
    "summary": "Predictive supply chain analytics system that monitors geopolitical news, extreme weather, and port congestion to alert logistics managers.",
    "description": "Predictive supply chain analytics system that monitors geopolitical news, extreme weather, and port congestion to alert logistics managers.\n\nProblem Context & Motivation:\nUnforeseen port strikes and extreme typhoons cascade into weeks of factory downtime without early rerouting.\n\nObjectives:\n- Map supplier dependency tiers into an interconnected multi-echelon graph.\n- Continuously extract disruption events from global news RSS and weather feeds.\n- Calculate estimated time of arrival (ETA) slippage and recommend alternate suppliers.\n\nFunctional Requirements:\n- Interactive world map showing shipping lanes, active weather systems, and supplier nodes.\n- Risk score indicator for every active bill of materials (BOM).\n- Automated mitigation playbook generator proposing alternative shipping routes.\n\nConstraints:\nReal-time news processing latency under 5 minutes from feed publish.\n\nExpected Deliverables:\nOperational dashboard with live risk alerts, affected SKU impact analysis, and route simulations.",
    "domain": "Artificial Intelligence and Machine Learning",
    "category": "Artificial Intelligence and Machine Learning",
    "difficulty": "medium",
    "requiredSkills": [
      "NLP",
      "Graph Networks",
      "Geospatial Data",
      "Python",
      "React"
    ],
    "tags": [
      "Logistics",
      "NLP",
      "Predictive Analytics",
      "Supply Chain"
    ],
    "targetAudience": "Global logistics directors and procurement coordinators",
    "motivation": "Unforeseen port strikes and extreme typhoons cascade into weeks of factory downtime without early rerouting.",
    "objectives": [
      "Map supplier dependency tiers into an interconnected multi-echelon graph.",
      "Continuously extract disruption events from global news RSS and weather feeds.",
      "Calculate estimated time of arrival (ETA) slippage and recommend alternate suppliers."
    ],
    "functionalRequirements": [
      "Interactive world map showing shipping lanes, active weather systems, and supplier nodes.",
      "Risk score indicator for every active bill of materials (BOM).",
      "Automated mitigation playbook generator proposing alternative shipping routes."
    ],
    "constraints": "Real-time news processing latency under 5 minutes from feed publish.",
    "expectedOutcome": "Operational dashboard with live risk alerts, affected SKU impact analysis, and route simulations.",
    "acceptanceCriteria": [
      "Accurately propagates simulated single-port blockage shock to downstream product delivery dates."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Event Extraction Accuracy",
        "weight": 35,
        "description": "Extracting location, severity, and timeframe from unstructured news."
      },
      {
        "criterion": "Supply Chain Graph Modeling",
        "weight": 35,
        "description": "Accurate ripple-effect impact calculation across tiers."
      },
      {
        "criterion": "Actionable Mitigations",
        "weight": 30,
        "description": "Feasibility and cost trade-off of suggested alternate logistics paths."
      }
    ],
    "recommendedTechnologies": [
      "Python",
      "NetworkX",
      "Leaflet / Mapbox",
      "FastAPI",
      "React"
    ],
    "estimatedScope": "36 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_ai-ml_13",
    "code": "AI-ML-13",
    "title": "Automated Scientific Literature Synthesis and Hypothesis Engine",
    "summary": "A biomedical knowledge discovery tool that constructs scientific claim graphs from PubMed papers to generate novel experimental hypotheses.",
    "description": "A biomedical knowledge discovery tool that constructs scientific claim graphs from PubMed papers to generate novel experimental hypotheses.\n\nProblem Context & Motivation:\nWith over 3 million papers published annually, scientists can no longer read across cross-disciplinary literature to discover serendipitous connections.\n\nObjectives:\n- Extract subject-predicate-object biological triples (Gene A inhibits Protein B) from open access papers.\n- Detect unstudied transitive connections between disparate disease domains.\n- Formulate testable research hypotheses with citation provenance trails.\n\nFunctional Requirements:\n- Literature search input connecting query terms through graph link prediction.\n- Visual citation graph showing supporting vs. conflicting evidence nodes.\n- Exportable hypothesis dossier with relevant experimental protocols.\n\nConstraints:\nMust provide verifiable DOI citations for every asserted claim link.\n\nExpected Deliverables:\nInteractive scientific graph explorer that synthesizes literature and surfaces high-confidence drug repurposing hypotheses.",
    "domain": "Artificial Intelligence and Machine Learning",
    "category": "Artificial Intelligence and Machine Learning",
    "difficulty": "hard",
    "requiredSkills": [
      "Knowledge Graphs",
      "Biomedical NLP",
      "Vector Search",
      "Python",
      "Neo4j"
    ],
    "tags": [
      "Biotech",
      "Knowledge Graph",
      "Research",
      "AI"
    ],
    "targetAudience": "Biopharmaceutical researchers and academic postdocs",
    "motivation": "With over 3 million papers published annually, scientists can no longer read across cross-disciplinary literature to discover serendipitous connections.",
    "objectives": [
      "Extract subject-predicate-object biological triples (Gene A inhibits Protein B) from open access papers.",
      "Detect unstudied transitive connections between disparate disease domains.",
      "Formulate testable research hypotheses with citation provenance trails."
    ],
    "functionalRequirements": [
      "Literature search input connecting query terms through graph link prediction.",
      "Visual citation graph showing supporting vs. conflicting evidence nodes.",
      "Exportable hypothesis dossier with relevant experimental protocols."
    ],
    "constraints": "Must provide verifiable DOI citations for every asserted claim link.",
    "expectedOutcome": "Interactive scientific graph explorer that synthesizes literature and surfaces high-confidence drug repurposing hypotheses.",
    "acceptanceCriteria": [
      "Discovers known published medical repurposing links through graph traversal."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Information Extraction Precision",
        "weight": 40,
        "description": "Faithful extraction of biological claims without hallucinations."
      },
      {
        "criterion": "Graph Discovery Logic",
        "weight": 35,
        "description": "Validity and novelty of generated transitive hypotheses."
      },
      {
        "criterion": "Citation Provenance",
        "weight": 25,
        "description": "Ease of tracing claims back to exact paper paragraphs."
      }
    ],
    "recommendedTechnologies": [
      "Neo4j",
      "FastAPI",
      "HuggingFace BioLinkBERT",
      "Cytoscape.js",
      "React"
    ],
    "estimatedScope": "48 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_ai-ml_14",
    "code": "AI-ML-14",
    "title": "Real-Time Sign Language Translation & Bi-Directional Speech Interface",
    "summary": "A webcam-based computer vision system that translates American Sign Language (ASL) into synthetic speech and speech into visual sign animations.",
    "description": "A webcam-based computer vision system that translates American Sign Language (ASL) into synthetic speech and speech into visual sign animations.\n\nProblem Context & Motivation:\nOver 70 million deaf individuals worldwide face daily communication barriers in healthcare, government, and retail.\n\nObjectives:\n- Track 3D hand landmarks, face expressions, and pose dynamics using MediaPipe.\n- Classify continuous sign language sentences with temporal sequence models.\n- Provide bidirectional conversion: signs to audio speech, and spoken audio to avatar sign animation.\n\nFunctional Requirements:\n- Client-side video frame capture running at 30 FPS.\n- Text and synthesized audio output of recognized signs in real-time.\n- Microphone speech recognition transcribing conversational partner into text and sign guide.\n\nConstraints:\nRuns purely in modern web browsers without requiring high-end dedicated GPUs.\n\nExpected Deliverables:\nLive video call interface with continuous sign-to-speech and speech-to-sign bidirectional capabilities.",
    "domain": "Artificial Intelligence and Machine Learning",
    "category": "Artificial Intelligence and Machine Learning",
    "difficulty": "hard",
    "requiredSkills": [
      "MediaPipe",
      "Computer Vision",
      "LSTM / Transformers",
      "Web Speech API",
      "React"
    ],
    "tags": [
      "Accessibility",
      "Computer Vision",
      "Speech AI",
      "Social Impact"
    ],
    "targetAudience": "Deaf and hard-of-hearing individuals communicating with non-signing service providers",
    "motivation": "Over 70 million deaf individuals worldwide face daily communication barriers in healthcare, government, and retail.",
    "objectives": [
      "Track 3D hand landmarks, face expressions, and pose dynamics using MediaPipe.",
      "Classify continuous sign language sentences with temporal sequence models.",
      "Provide bidirectional conversion: signs to audio speech, and spoken audio to avatar sign animation."
    ],
    "functionalRequirements": [
      "Client-side video frame capture running at 30 FPS.",
      "Text and synthesized audio output of recognized signs in real-time.",
      "Microphone speech recognition transcribing conversational partner into text and sign guide."
    ],
    "constraints": "Runs purely in modern web browsers without requiring high-end dedicated GPUs.",
    "expectedOutcome": "Live video call interface with continuous sign-to-speech and speech-to-sign bidirectional capabilities.",
    "acceptanceCriteria": [
      "Correctly recognizes common 30+ ASL conversational signs and fingerspelling."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Sign Recognition Accuracy",
        "weight": 40,
        "description": "Robustness across skin tones, hand sizes, and lighting conditions."
      },
      {
        "criterion": "Bidirectional Latency",
        "weight": 35,
        "description": "Smooth real-time experience during conversational turn-taking."
      },
      {
        "criterion": "Accessibility & Usability",
        "weight": 25,
        "description": "Clean UI designed with deaf community feedback in mind."
      }
    ],
    "recommendedTechnologies": [
      "TensorFlow.js",
      "MediaPipe Hands",
      "React",
      "Web Speech API"
    ],
    "estimatedScope": "48 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_ai-ml_15",
    "code": "AI-ML-15",
    "title": "Neural Video Compression for Ultra-Low Bandwidth Telemedicine",
    "summary": "An intelligent video codec utilizing keypoint-driven neural face reconstruction to stream clinical video calls over 2G cellular connections.",
    "description": "An intelligent video codec utilizing keypoint-driven neural face reconstruction to stream clinical video calls over 2G cellular connections.\n\nProblem Context & Motivation:\nStandard H.264/H.265 video calls freeze and drop frames on unstable rural networks, preventing doctor consultations.\n\nObjectives:\n- Extract compact facial keypoints (sub-1KB per frame) instead of transmitting raw video frames.\n- Reconstruct realistic, high-fidelity video on the receiving end using a neural generative decoder.\n- Reduce required streaming bandwidth by 90% compared to standard video conferencing.\n\nFunctional Requirements:\n- Video capture pipeline measuring real-time bitrate savings.\n- Local neural keypoint encoder and remote decoder synchronization.\n- Fallback to low-res traditional frame transmission when network stabilizes.\n\nConstraints:\nBandwidth consumption under 30 kbps while maintaining intelligible facial expression fidelity.\n\nExpected Deliverables:\nSide-by-side comparison web demo showing standard video stuttering vs. smooth neural stream on simulated 2G connection.",
    "domain": "Artificial Intelligence and Machine Learning",
    "category": "Artificial Intelligence and Machine Learning",
    "difficulty": "hard",
    "requiredSkills": [
      "Autoencoders",
      "Video Codecs",
      "Generative AI",
      "WebRTC",
      "Python"
    ],
    "tags": [
      "Telemedicine",
      "Compression",
      "Edge AI",
      "Connectivity"
    ],
    "targetAudience": "Rural clinics and mobile medical teams in low-connectivity regions",
    "motivation": "Standard H.264/H.265 video calls freeze and drop frames on unstable rural networks, preventing doctor consultations.",
    "objectives": [
      "Extract compact facial keypoints (sub-1KB per frame) instead of transmitting raw video frames.",
      "Reconstruct realistic, high-fidelity video on the receiving end using a neural generative decoder.",
      "Reduce required streaming bandwidth by 90% compared to standard video conferencing."
    ],
    "functionalRequirements": [
      "Video capture pipeline measuring real-time bitrate savings.",
      "Local neural keypoint encoder and remote decoder synchronization.",
      "Fallback to low-res traditional frame transmission when network stabilizes."
    ],
    "constraints": "Bandwidth consumption under 30 kbps while maintaining intelligible facial expression fidelity.",
    "expectedOutcome": "Side-by-side comparison web demo showing standard video stuttering vs. smooth neural stream on simulated 2G connection.",
    "acceptanceCriteria": [
      "Maintains 24 FPS video reconstruction at < 40 kbps bandwidth."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Bandwidth Reduction Ratio",
        "weight": 40,
        "description": "Demonstrated data savings relative to standard WebRTC."
      },
      {
        "criterion": "Reconstruction Quality & Latency",
        "weight": 35,
        "description": "Lip sync preservation and end-to-end latency."
      },
      {
        "criterion": "Telemedicine UI Integration",
        "weight": 25,
        "description": "Doctor consultation interface with network quality meters."
      }
    ],
    "recommendedTechnologies": [
      "PyTorch",
      "ONNX Runtime Web",
      "WebSockets",
      "React",
      "Canvas API"
    ],
    "estimatedScope": "48 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_ai-ml_16",
    "code": "AI-ML-16",
    "title": "Predictive Maintenance for Renewable Energy Turbines",
    "summary": "Multi-sensor vibration and thermal telemetry analytics platform predicting wind turbine gearbox failures weeks before breakdown.",
    "description": "Multi-sensor vibration and thermal telemetry analytics platform predicting wind turbine gearbox failures weeks before breakdown.\n\nProblem Context & Motivation:\nTurbine gearbox replacement costs upwards of $300,000 and causes months of lost green energy generation when unplanned.\n\nObjectives:\n- Process high-frequency accelerometer and bearing temperature sensor streams.\n- Extract frequency-domain fast Fourier transform (FFT) harmonics to identify microscopic wear.\n- Estimate Remaining Useful Life (RUL) with confidence bounds.\n\nFunctional Requirements:\n- Turbine fleet map dashboard indicating healthy, warning, and critical assets.\n- Spectral waterfall chart showing vibration frequencies over time.\n- Automated work order creation with recommended replacement parts.\n\nConstraints:\nFalse alarm rate < 1% to prevent unnecessary offshore service deployments.\n\nExpected Deliverables:\nInteractive asset management dashboard featuring real-time telemetry playback and RUL prediction.",
    "domain": "Artificial Intelligence and Machine Learning",
    "category": "Artificial Intelligence and Machine Learning",
    "difficulty": "medium",
    "requiredSkills": [
      "Time Series",
      "Anomaly Detection",
      "Scikit-Learn",
      "FastAPI",
      "React"
    ],
    "tags": [
      "CleanTech",
      "IoT",
      "Predictive Maintenance",
      "Renewable Energy"
    ],
    "targetAudience": "Wind farm operators and renewable asset maintenance managers",
    "motivation": "Turbine gearbox replacement costs upwards of $300,000 and causes months of lost green energy generation when unplanned.",
    "objectives": [
      "Process high-frequency accelerometer and bearing temperature sensor streams.",
      "Extract frequency-domain fast Fourier transform (FFT) harmonics to identify microscopic wear.",
      "Estimate Remaining Useful Life (RUL) with confidence bounds."
    ],
    "functionalRequirements": [
      "Turbine fleet map dashboard indicating healthy, warning, and critical assets.",
      "Spectral waterfall chart showing vibration frequencies over time.",
      "Automated work order creation with recommended replacement parts."
    ],
    "constraints": "False alarm rate < 1% to prevent unnecessary offshore service deployments.",
    "expectedOutcome": "Interactive asset management dashboard featuring real-time telemetry playback and RUL prediction.",
    "acceptanceCriteria": [
      "Correctly detects early bearing degradation on benchmark turbine test data 14 days before failure."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Failure Prediction Lead Time",
        "weight": 40,
        "description": "Ability to detect subtle precursor degradation signals."
      },
      {
        "criterion": "Signal Processing Quality",
        "weight": 35,
        "description": "FFT feature engineering and noise filtering."
      },
      {
        "criterion": "Maintenance Workflow",
        "weight": 25,
        "description": "Work order dispatching and financial impact estimation."
      }
    ],
    "recommendedTechnologies": [
      "FastAPI",
      "SciPy",
      "Recharts / Highcharts",
      "React",
      "Tailwind CSS"
    ],
    "estimatedScope": "36 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_ai-ml_17",
    "code": "AI-ML-17",
    "title": "Explainable Credit Underwriting Model for Unbanked Populations",
    "summary": "An alternative data credit scoring engine using mobile utility payments and remittance history with transparent SHAP explanations.",
    "description": "An alternative data credit scoring engine using mobile utility payments and remittance history with transparent SHAP explanations.\n\nProblem Context & Motivation:\nOver 1.4 billion adults lack formal credit bureau scores, denying them access to capital despite reliable utility payment histories.\n\nObjectives:\n- Aggregate non-traditional repayment data (telecom top-ups, rent, utility bills).\n- Train a gradient-boosted underwriting model audited for demographic parity and fairness.\n- Provide plain-language reason codes (FCRA compliant) explaining loan approval or decline.\n\nFunctional Requirements:\n- Applicant onboarding form with automated alternate data upload.\n- Credit score visualizer with interactive waterfall SHAP contribution chart.\n- Actionable borrower coaching tips showing how to improve credit eligibility.\n\nConstraints:\nZero disparate impact across protected demographic categories (Fair Lending compliance).\n\nExpected Deliverables:\nWeb application for loan officers and borrowers displaying transparent scoring and counterfactual explanations.",
    "domain": "Artificial Intelligence and Machine Learning",
    "category": "Artificial Intelligence and Machine Learning",
    "difficulty": "medium",
    "requiredSkills": [
      "XGBoost",
      "SHAP",
      "Explainable AI",
      "Fairness Metrics",
      "Python"
    ],
    "tags": [
      "FinTech",
      "Financial Inclusion",
      "Explainability",
      "Responsible AI"
    ],
    "targetAudience": "Micro-lending institutions and credit underwriters in developing markets",
    "motivation": "Over 1.4 billion adults lack formal credit bureau scores, denying them access to capital despite reliable utility payment histories.",
    "objectives": [
      "Aggregate non-traditional repayment data (telecom top-ups, rent, utility bills).",
      "Train a gradient-boosted underwriting model audited for demographic parity and fairness.",
      "Provide plain-language reason codes (FCRA compliant) explaining loan approval or decline."
    ],
    "functionalRequirements": [
      "Applicant onboarding form with automated alternate data upload.",
      "Credit score visualizer with interactive waterfall SHAP contribution chart.",
      "Actionable borrower coaching tips showing how to improve credit eligibility."
    ],
    "constraints": "Zero disparate impact across protected demographic categories (Fair Lending compliance).",
    "expectedOutcome": "Web application for loan officers and borrowers displaying transparent scoring and counterfactual explanations.",
    "acceptanceCriteria": [
      "Achieves equalized odds ratio > 0.90 while outperforming random default baseline by 30%."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Model Fairness & Bias Audit",
        "weight": 40,
        "description": "Equalized opportunities across demographic slices."
      },
      {
        "criterion": "Explainability Clarity",
        "weight": 35,
        "description": "Comprehensible SHAP breakdown for non-technical borrowers."
      },
      {
        "criterion": "Actionable Borrower Guidance",
        "weight": 25,
        "description": "Quality of personalized steps to reach approval threshold."
      }
    ],
    "recommendedTechnologies": [
      "XGBoost",
      "SHAP",
      "Fairlearn",
      "FastAPI",
      "React"
    ],
    "estimatedScope": "36 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_ai-ml_18",
    "code": "AI-ML-18",
    "title": "Zero-Shot Audio Separation for Emergency Dispatch Call Centers",
    "summary": "An intelligent audio cleaning pipeline that isolates caller speech from frantic screams, sirens, gunshots, and car crashes in 911 calls.",
    "description": "An intelligent audio cleaning pipeline that isolates caller speech from frantic screams, sirens, gunshots, and car crashes in 911 calls.\n\nProblem Context & Motivation:\nCritical address details in emergency calls are frequently drowned out by background panic and sirens, delaying ambulances.\n\nObjectives:\n- Isolate foreground voice from overlapping acoustic noise tracks in real time.\n- Output independent audio stems (caller voice, background noise, ambient environment).\n- Transcribe cleaned caller voice with instant location and entity extraction.\n\nFunctional Requirements:\n- Audio upload and live microphone input with before/after A/B audio player.\n- Multi-track slider allowing dispatcher to independently amplify or mute caller speech vs. background.\n- Emergency keyword highlighting (weapons, fire, medical symptoms).\n\nConstraints:\nReal-time processing latency < 200ms; preservation of critical acoustic cues in secondary stem.\n\nExpected Deliverables:\nDispatch terminal audio workstation featuring live stem separation and emergency entity extraction.",
    "domain": "Artificial Intelligence and Machine Learning",
    "category": "Artificial Intelligence and Machine Learning",
    "difficulty": "hard",
    "requiredSkills": [
      "Audio Separation",
      "Conv-TasNet",
      "PyTorch",
      "FastAPI",
      "Web Audio"
    ],
    "tags": [
      "Emergency Response",
      "Audio AI",
      "Public Safety",
      "Speech"
    ],
    "targetAudience": "911 emergency dispatchers and first responder dispatch centers",
    "motivation": "Critical address details in emergency calls are frequently drowned out by background panic and sirens, delaying ambulances.",
    "objectives": [
      "Isolate foreground voice from overlapping acoustic noise tracks in real time.",
      "Output independent audio stems (caller voice, background noise, ambient environment).",
      "Transcribe cleaned caller voice with instant location and entity extraction."
    ],
    "functionalRequirements": [
      "Audio upload and live microphone input with before/after A/B audio player.",
      "Multi-track slider allowing dispatcher to independently amplify or mute caller speech vs. background.",
      "Emergency keyword highlighting (weapons, fire, medical symptoms)."
    ],
    "constraints": "Real-time processing latency < 200ms; preservation of critical acoustic cues in secondary stem.",
    "expectedOutcome": "Dispatch terminal audio workstation featuring live stem separation and emergency entity extraction.",
    "acceptanceCriteria": [
      "Improves automatic speech recognition (ASR) transcription accuracy by > 40% on noisy emergency call samples."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Speech Intelligibility Improvement",
        "weight": 40,
        "description": "SI-SDR improvement and artifact-free vocal clarity."
      },
      {
        "criterion": "Low Latency Performance",
        "weight": 35,
        "description": "Near instantaneous audio chunk streaming."
      },
      {
        "criterion": "Dispatcher Interface",
        "weight": 25,
        "description": "Usability under high-stress emergency dispatch conditions."
      }
    ],
    "recommendedTechnologies": [
      "PyTorch",
      "Asteroid / SpeechBrain",
      "FastAPI",
      "Web Audio API",
      "React"
    ],
    "estimatedScope": "48 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_ai-ml_19",
    "code": "AI-ML-19",
    "title": "Semantic 3D Scene Reconstruction from Sparse Smartphone Photos",
    "summary": "A Gaussian Splatting and NeRF pipeline turning 5-10 casual smartphone photos into an interactive, photorealistic 3D spatial model.",
    "description": "A Gaussian Splatting and NeRF pipeline turning 5-10 casual smartphone photos into an interactive, photorealistic 3D spatial model.\n\nProblem Context & Motivation:\n3D scanning currently requires expensive LiDAR hardware or 100+ dense camera captures, making digital twin creation slow.\n\nObjectives:\n- Estimate camera poses using Structure from Motion (SfM) from minimal photos.\n- Train a 3D Gaussian Splatting representation optimized for rapid convergence.\n- Render interactive 6-DOF flythroughs in standard WebGL browsers.\n\nFunctional Requirements:\n- Photo drag-and-drop uploader with image quality and overlap feedback.\n- Cloud or local training progress visualizer.\n- Interactive WebGL camera navigation with spatial distance measuring tools.\n\nConstraints:\nReconstruction must complete in under 5 minutes on consumer GPUs; browser viewer runs at 60 FPS.\n\nExpected Deliverables:\nWeb application where users drop photos and immediately navigate an interactive 3D spatial reconstruction.",
    "domain": "Artificial Intelligence and Machine Learning",
    "category": "Artificial Intelligence and Machine Learning",
    "difficulty": "hard",
    "requiredSkills": [
      "3D Gaussian Splatting",
      "NeRF",
      "Three.js",
      "Computer Vision",
      "Python"
    ],
    "tags": [
      "3D Vision",
      "Gaussian Splatting",
      "Spatial Computing",
      "Graphics"
    ],
    "targetAudience": "Real estate appraisers, insurance claims adjusters, and indie game developers",
    "motivation": "3D scanning currently requires expensive LiDAR hardware or 100+ dense camera captures, making digital twin creation slow.",
    "objectives": [
      "Estimate camera poses using Structure from Motion (SfM) from minimal photos.",
      "Train a 3D Gaussian Splatting representation optimized for rapid convergence.",
      "Render interactive 6-DOF flythroughs in standard WebGL browsers."
    ],
    "functionalRequirements": [
      "Photo drag-and-drop uploader with image quality and overlap feedback.",
      "Cloud or local training progress visualizer.",
      "Interactive WebGL camera navigation with spatial distance measuring tools."
    ],
    "constraints": "Reconstruction must complete in under 5 minutes on consumer GPUs; browser viewer runs at 60 FPS.",
    "expectedOutcome": "Web application where users drop photos and immediately navigate an interactive 3D spatial reconstruction.",
    "acceptanceCriteria": [
      "Generates recognizable 3D spatial model from under 10 overlapping room photos."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Visual Fidelity & Geometry",
        "weight": 40,
        "description": "Photorealism and structural accuracy of reconstructed mesh/splat."
      },
      {
        "criterion": "Reconstruction Speed",
        "weight": 35,
        "description": "Fast convergence from sparse inputs."
      },
      {
        "criterion": "Browser Viewer Smoothness",
        "weight": 25,
        "description": "Responsive Three.js/WebGL navigation and measuring tools."
      }
    ],
    "recommendedTechnologies": [
      "PyTorch",
      "COLMAP / PyCOLMAP",
      "FastAPI",
      "Three.js",
      "React"
    ],
    "estimatedScope": "48 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_ai-ml_20",
    "code": "AI-ML-20",
    "title": "Automated Code Refactoring & Architectural Debt Reducer",
    "summary": "A static analysis and LLM agent that detects complex circular dependencies and God-classes, proposing structured modular refactors.",
    "description": "A static analysis and LLM agent that detects complex circular dependencies and God-classes, proposing structured modular refactors.\n\nProblem Context & Motivation:\nLegacy codebases accumulate technical debt that paralyzes team velocity and causes recurring regressions.\n\nObjectives:\n- Construct code dependency graphs from repository import trees.\n- Identify high coupling, low cohesion, and cyclomatic complexity hotspots.\n- Generate stepwise refactoring plans that decompose monolithic modules into clean interfaces.\n\nFunctional Requirements:\n- Git repository analysis dashboard with interactive dependency graph.\n- Architectural health score calculated from cyclomatic complexity and coupling metrics.\n- Interactive code diff viewer showing proposed modular splits with automated tests.\n\nConstraints:\nGenerated refactor must pass 100% of existing repository unit tests.\n\nExpected Deliverables:\nDeveloper portal analyzing software repositories and providing automated modularization pull requests.",
    "domain": "Artificial Intelligence and Machine Learning",
    "category": "Artificial Intelligence and Machine Learning",
    "difficulty": "medium",
    "requiredSkills": [
      "Static Analysis",
      "Code Graphs",
      "LLMs",
      "TypeScript",
      "Python"
    ],
    "tags": [
      "Software Engineering",
      "Architecture",
      "Refactoring",
      "DevTools"
    ],
    "targetAudience": "Engineering leads and enterprise modernization architects",
    "motivation": "Legacy codebases accumulate technical debt that paralyzes team velocity and causes recurring regressions.",
    "objectives": [
      "Construct code dependency graphs from repository import trees.",
      "Identify high coupling, low cohesion, and cyclomatic complexity hotspots.",
      "Generate stepwise refactoring plans that decompose monolithic modules into clean interfaces."
    ],
    "functionalRequirements": [
      "Git repository analysis dashboard with interactive dependency graph.",
      "Architectural health score calculated from cyclomatic complexity and coupling metrics.",
      "Interactive code diff viewer showing proposed modular splits with automated tests."
    ],
    "constraints": "Generated refactor must pass 100% of existing repository unit tests.",
    "expectedOutcome": "Developer portal analyzing software repositories and providing automated modularization pull requests.",
    "acceptanceCriteria": [
      "Successfully reduces cyclomatic complexity and breaks circular dependencies in sample legacy repo."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Architectural Analysis Depth",
        "weight": 40,
        "description": "Insightfulness of dependency graph and debt metrics."
      },
      {
        "criterion": "Refactoring Safety",
        "weight": 35,
        "description": "Non-breaking code transformations with interface preservation."
      },
      {
        "criterion": "Diff Visualization & PR Workflow",
        "weight": 25,
        "description": "Clarity of proposed modular decomposition."
      }
    ],
    "recommendedTechnologies": [
      "TypeScript",
      "Tree-sitter",
      "D3.js / React Flow",
      "FastAPI",
      "Docker"
    ],
    "estimatedScope": "36 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_web_01",
    "code": "WEB-01",
    "title": "Offline-First Collaborative Field Dispatch & Inventory Management",
    "summary": "A resilient progressive web app enabling technicians in remote mines and tunnels to manage work orders with conflict-free CRDT sync.",
    "description": "A resilient progressive web app enabling technicians in remote mines and tunnels to manage work orders with conflict-free CRDT sync.\n\nProblem Context & Motivation:\nField workers lose critical audit trails and inventory data when mobile connections drop in remote job sites.\n\nObjectives:\n- Store all application state, forms, and digital signatures locally in IndexedDB.\n- Resolve concurrent multi-user inventory edits automatically using state-based CRDTs.\n- Seamless background synchronization upon network reconnection.\n\nFunctional Requirements:\n- PWA installable on iOS and Android with persistent offline cache.\n- Multi-step work order form with photo attachment compression and digital stylus signature.\n- Visual sync queue showing pending, syncing, and reconciled transactions.\n\nConstraints:\nZero data loss during unexpected device power loss or browser termination.\n\nExpected Deliverables:\nFully offline-capable web application that syncs edits across multiple disconnected tabs upon reconnecting.",
    "domain": "Web and Mobile Development",
    "category": "Web and Mobile Development",
    "difficulty": "hard",
    "requiredSkills": [
      "CRDTs (Yjs)",
      "IndexedDB",
      "Service Workers",
      "PWA",
      "React"
    ],
    "tags": [
      "Offline-First",
      "PWA",
      "CRDT",
      "Field Service"
    ],
    "targetAudience": "Field service technicians, utility repair crews, warehouse operators",
    "motivation": "Field workers lose critical audit trails and inventory data when mobile connections drop in remote job sites.",
    "objectives": [
      "Store all application state, forms, and digital signatures locally in IndexedDB.",
      "Resolve concurrent multi-user inventory edits automatically using state-based CRDTs.",
      "Seamless background synchronization upon network reconnection."
    ],
    "functionalRequirements": [
      "PWA installable on iOS and Android with persistent offline cache.",
      "Multi-step work order form with photo attachment compression and digital stylus signature.",
      "Visual sync queue showing pending, syncing, and reconciled transactions."
    ],
    "constraints": "Zero data loss during unexpected device power loss or browser termination.",
    "expectedOutcome": "Fully offline-capable web application that syncs edits across multiple disconnected tabs upon reconnecting.",
    "acceptanceCriteria": [
      "Creates work orders offline, reconciles conflicts with zero data loss when brought online."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Offline Reliability & CRDT Implementation",
        "weight": 40,
        "description": "Robustness of local storage and conflict resolution."
      },
      {
        "criterion": "Mobile Field UX",
        "weight": 35,
        "description": "Tactile, high-contrast, glove-friendly mobile user interface."
      },
      {
        "criterion": "Sync Transparency",
        "weight": 25,
        "description": "Clear status indicators for pending changes and background sync."
      }
    ],
    "recommendedTechnologies": [
      "React",
      "Yjs",
      "IndexedDB / Dexie.js",
      "Service Workers",
      "Tailwind CSS"
    ],
    "estimatedScope": "36 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_web_02",
    "code": "WEB-02",
    "title": "Micro-Frontend Design System with Live Sandbox & Theme Tokens",
    "summary": "A framework-agnostic design system with module federation, CSS design tokens, and an interactive component sandbox.",
    "description": "A framework-agnostic design system with module federation, CSS design tokens, and an interactive component sandbox.\n\nProblem Context & Motivation:\nInconsistent UI components and fragmented versioning slow down enterprise product releases and dilute brand trust.\n\nObjectives:\n- Publish atomic design components consumed dynamically via Webpack Module Federation.\n- Support runtime theme token switching (dark/light, high contrast, brand skins).\n- Provide an interactive documentation playground with live prop controls and accessibility scoring.\n\nFunctional Requirements:\n- Live component playground with editable props and copyable code snippets.\n- Automated WCAG 2.1 AA contrast checker built directly into the color token picker.\n- Demonstration host app consuming components from remote federated bundles.\n\nConstraints:\nComponent bundle size < 25KB gzipped per primary component.\n\nExpected Deliverables:\nInteractive design system portal and demo host app verifying dynamic runtime federation.",
    "domain": "Web and Mobile Development",
    "category": "Web and Mobile Development",
    "difficulty": "medium",
    "requiredSkills": [
      "Webpack Module Federation",
      "Tailwind CSS",
      "TypeScript",
      "Web Components",
      "React"
    ],
    "tags": [
      "Design System",
      "Micro-Frontends",
      "DevTools",
      "Frontend Architecture"
    ],
    "targetAudience": "Enterprise frontend engineering teams coordinating across dozens of autonomous squads",
    "motivation": "Inconsistent UI components and fragmented versioning slow down enterprise product releases and dilute brand trust.",
    "objectives": [
      "Publish atomic design components consumed dynamically via Webpack Module Federation.",
      "Support runtime theme token switching (dark/light, high contrast, brand skins).",
      "Provide an interactive documentation playground with live prop controls and accessibility scoring."
    ],
    "functionalRequirements": [
      "Live component playground with editable props and copyable code snippets.",
      "Automated WCAG 2.1 AA contrast checker built directly into the color token picker.",
      "Demonstration host app consuming components from remote federated bundles."
    ],
    "constraints": "Component bundle size < 25KB gzipped per primary component.",
    "expectedOutcome": "Interactive design system portal and demo host app verifying dynamic runtime federation.",
    "acceptanceCriteria": [
      "Host application dynamically updates branding theme without rebuilding remote micro-apps."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Architectural Decoupling",
        "weight": 40,
        "description": "Clean module federation setup and runtime resilience."
      },
      {
        "criterion": "Accessibility & Token Architecture",
        "weight": 35,
        "description": "Adherence to WCAG standards and token extensibility."
      },
      {
        "criterion": "Documentation & Sandbox UX",
        "weight": 25,
        "description": "Interactive playground quality and developer documentation."
      }
    ],
    "recommendedTechnologies": [
      "Vite / Webpack Federation",
      "TypeScript",
      "Tailwind CSS",
      "Radix UI",
      "React"
    ],
    "estimatedScope": "36 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_web_03",
    "code": "WEB-03",
    "title": "Progressive Web App for Disaster Relief Coordination & SOS Beaconing",
    "summary": "A lightweight emergency beacon and resource coordination PWA using Web Bluetooth and local mesh caching for hurricane relief.",
    "description": "A lightweight emergency beacon and resource coordination PWA using Web Bluetooth and local mesh caching for hurricane relief.\n\nProblem Context & Motivation:\nCellular towers fail during hurricanes, cutting off survivors from communicating urgent medical and food supply needs.\n\nObjectives:\n- Broadcast SOS beacons via Web Bluetooth and local peer storage.\n- Cache offline geographic shelter and water distribution maps.\n- Allow volunteers to log rescued households and synchronize data opportunistically.\n\nFunctional Requirements:\n- One-touch SOS distress beacon with GPS coordinates and medical status.\n- Interactive offline shelter map with routing directions.\n- Volunteer inventory checklist with sync status.\n\nConstraints:\nInitial PWA payload < 2MB to install over congested, intermittent emergency networks.\n\nExpected Deliverables:\nInstallable emergency PWA that operates without active internet and shares data between nearby devices.",
    "domain": "Web and Mobile Development",
    "category": "Web and Mobile Development",
    "difficulty": "hard",
    "requiredSkills": [
      "PWA",
      "Web Bluetooth API",
      "Service Workers",
      "Leaflet",
      "IndexedDB"
    ],
    "tags": [
      "Emergency",
      "PWA",
      "Disaster Relief",
      "Web APIs"
    ],
    "targetAudience": "Disaster survivors seeking food/water and volunteer rescue coordinators",
    "motivation": "Cellular towers fail during hurricanes, cutting off survivors from communicating urgent medical and food supply needs.",
    "objectives": [
      "Broadcast SOS beacons via Web Bluetooth and local peer storage.",
      "Cache offline geographic shelter and water distribution maps.",
      "Allow volunteers to log rescued households and synchronize data opportunistically."
    ],
    "functionalRequirements": [
      "One-touch SOS distress beacon with GPS coordinates and medical status.",
      "Interactive offline shelter map with routing directions.",
      "Volunteer inventory checklist with sync status."
    ],
    "constraints": "Initial PWA payload < 2MB to install over congested, intermittent emergency networks.",
    "expectedOutcome": "Installable emergency PWA that operates without active internet and shares data between nearby devices.",
    "acceptanceCriteria": [
      "Caches maps and resources offline; generates exportable emergency beacon payload."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Emergency Reliability",
        "weight": 40,
        "description": "Functionality when disconnected from internet access."
      },
      {
        "criterion": "Performance & Bundle Size",
        "weight": 35,
        "description": "Fast initial load under throttled 2G network conditions."
      },
      {
        "criterion": "Intuitive High-Stress UX",
        "weight": 25,
        "description": "Accessible UI that panicked users can navigate effortlessly."
      }
    ],
    "recommendedTechnologies": [
      "React",
      "Service Workers",
      "Leaflet",
      "Dexie.js",
      "Web Bluetooth API"
    ],
    "estimatedScope": "36 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_web_04",
    "code": "WEB-04",
    "title": "Ultra-Accessible Screen Reader Optimized Collaborative Spreadsheet",
    "summary": "A keyboard-first, ARIA-audited spreadsheet web application built specifically for blind and visually impaired financial analysts.",
    "description": "A keyboard-first, ARIA-audited spreadsheet web application built specifically for blind and visually impaired financial analysts.\n\nProblem Context & Motivation:\nMainstream spreadsheet software is notoriously difficult for screen reader users to navigate formula hierarchies and data trends.\n\nObjectives:\n- Implement full ARIA grid semantics with intuitive 2D acoustic audio sonification.\n- Provide spatial audio cues that pitch up or down to reflect column data trends.\n- Support collaborative formula editing with live verbalized cursor awareness.\n\nFunctional Requirements:\n- Complete keyboard navigation (no mouse required for any function).\n- Audio sonification player translating cell ranges into harmonic sound graphs.\n- Formula builder with natural-language audio explanation of circular dependencies.\n\nConstraints:\n100% Lighthouse Accessibility score; tested with NVDA / VoiceOver.\n\nExpected Deliverables:\nA web spreadsheet where visually impaired users can navigate, analyze, and build formulas effortlessly.",
    "domain": "Web and Mobile Development",
    "category": "Web and Mobile Development",
    "difficulty": "hard",
    "requiredSkills": [
      "WAI-ARIA",
      "Keyboard Navigation",
      "Web Audio API",
      "React",
      "TypeScript"
    ],
    "tags": [
      "Accessibility",
      "Spreadsheet",
      "FinTech",
      "WAI-ARIA"
    ],
    "targetAudience": "Visually impaired analysts, students, and accessibility compliance officers",
    "motivation": "Mainstream spreadsheet software is notoriously difficult for screen reader users to navigate formula hierarchies and data trends.",
    "objectives": [
      "Implement full ARIA grid semantics with intuitive 2D acoustic audio sonification.",
      "Provide spatial audio cues that pitch up or down to reflect column data trends.",
      "Support collaborative formula editing with live verbalized cursor awareness."
    ],
    "functionalRequirements": [
      "Complete keyboard navigation (no mouse required for any function).",
      "Audio sonification player translating cell ranges into harmonic sound graphs.",
      "Formula builder with natural-language audio explanation of circular dependencies."
    ],
    "constraints": "100% Lighthouse Accessibility score; tested with NVDA / VoiceOver.",
    "expectedOutcome": "A web spreadsheet where visually impaired users can navigate, analyze, and build formulas effortlessly.",
    "acceptanceCriteria": [
      "Passes all W3C ARIA Authoring Practices Guide requirements for interactive data grids."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Accessibility & ARIA Compliance",
        "weight": 45,
        "description": "Flawless screen reader announcements and focus management."
      },
      {
        "criterion": "Data Sonification Innovation",
        "weight": 30,
        "description": "Use of sound pitch to convey statistical data curves."
      },
      {
        "criterion": "Spreadsheet Functionality",
        "weight": 25,
        "description": "Support for standard math formulas (SUM, AVG, IF)."
      }
    ],
    "recommendedTechnologies": [
      "React",
      "TypeScript",
      "Tone.js / Web Audio API",
      "Tailwind CSS"
    ],
    "estimatedScope": "48 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_web_05",
    "code": "WEB-05",
    "title": "Local-First Encrypted Personal Knowledge Base with Peer-to-Peer Sync",
    "summary": "A private markdown note-taking app with end-to-end encryption (E2EE), bi-directional linking, and WebRTC direct peer synchronization.",
    "description": "A private markdown note-taking app with end-to-end encryption (E2EE), bi-directional linking, and WebRTC direct peer synchronization.\n\nProblem Context & Motivation:\nCloud note-taking services routinely scan user notes for AI training and risk data exposure during server breaches.\n\nObjectives:\n- Encrypt all notes locally using AES-GCM 256 before storing in browser IndexedDB.\n- Establish peer-to-peer WebRTC data channels to sync devices without intermediary cloud databases.\n- Render interactive knowledge graph visualizers showing connected note links.\n\nFunctional Requirements:\n- Rich markdown editor with wiki-style [[bracket]] linking.\n- Interactive Force-Directed note connection graph.\n- QR code pairing flow that exchanges WebRTC signaling keys for instant P2P sync.\n\nConstraints:\nZero unencrypted data leaves the browser; zero central servers storing note content.\n\nExpected Deliverables:\nProduction-ready local-first desktop/mobile web note app with instant P2P device synchronization.",
    "domain": "Web and Mobile Development",
    "category": "Web and Mobile Development",
    "difficulty": "medium",
    "requiredSkills": [
      "WebCrypto API",
      "WebRTC",
      "IndexedDB",
      "Markdown",
      "React"
    ],
    "tags": [
      "Local-First",
      "Privacy",
      "E2EE",
      "Productivity"
    ],
    "targetAudience": "Security-conscious journalists, researchers, and privacy advocates",
    "motivation": "Cloud note-taking services routinely scan user notes for AI training and risk data exposure during server breaches.",
    "objectives": [
      "Encrypt all notes locally using AES-GCM 256 before storing in browser IndexedDB.",
      "Establish peer-to-peer WebRTC data channels to sync devices without intermediary cloud databases.",
      "Render interactive knowledge graph visualizers showing connected note links."
    ],
    "functionalRequirements": [
      "Rich markdown editor with wiki-style [[bracket]] linking.",
      "Interactive Force-Directed note connection graph.",
      "QR code pairing flow that exchanges WebRTC signaling keys for instant P2P sync."
    ],
    "constraints": "Zero unencrypted data leaves the browser; zero central servers storing note content.",
    "expectedOutcome": "Production-ready local-first desktop/mobile web note app with instant P2P device synchronization.",
    "acceptanceCriteria": [
      "Syncs notes between two browser windows via direct WebRTC data channel with AES encryption."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Cryptographic Security",
        "weight": 40,
        "description": "Sound implementation of WebCrypto and key derivation (PBKDF2)."
      },
      {
        "criterion": "P2P Sync Reliability",
        "weight": 35,
        "description": "Smooth WebRTC connection and conflict handling."
      },
      {
        "criterion": "Note-Taking UX & Graph",
        "weight": 25,
        "description": "Fluid markdown editing and graph rendering."
      }
    ],
    "recommendedTechnologies": [
      "React",
      "WebCrypto API",
      "PeerJS / WebRTC",
      "D3.js",
      "Dexie.js"
    ],
    "estimatedScope": "36 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_web_06",
    "code": "WEB-06",
    "title": "Cross-Platform Telehealth Consultation App with WebRTC Fallbacks",
    "summary": "A mobile-responsive clinical consultation platform featuring resilient video streaming, vitals capture, and real-time transcription.",
    "description": "A mobile-responsive clinical consultation platform featuring resilient video streaming, vitals capture, and real-time transcription.\n\nProblem Context & Motivation:\nPatients with poor technical literacy often struggle with complex tele-visit app downloads and video permission errors.\n\nObjectives:\n- Provide one-click browser-based video consultations with zero app installation.\n- Implement automatic audio/video bitrate downscaling when cellular connection degrades.\n- Provide in-call secure photo sharing for dermatological lesion assessment.\n\nFunctional Requirements:\n- Virtual waiting room with real-time queue position indicators.\n- Encrypted WebRTC peer video room with screen-sharing and high-res snapshot tools.\n- Automated clinical visit summary generated from in-call speech transcription.\n\nConstraints:\nHIPAA-compliant signaling architecture; audio continues without drop during video freeze.\n\nExpected Deliverables:\nWorking doctor-patient video room with waiting room triage, screen sharing, and post-call notes.",
    "domain": "Web and Mobile Development",
    "category": "Web and Mobile Development",
    "difficulty": "medium",
    "requiredSkills": [
      "WebRTC",
      "Socket.io",
      "React",
      "Node.js",
      "Web Speech API"
    ],
    "tags": [
      "Telehealth",
      "WebRTC",
      "Healthcare",
      "Mobile Web"
    ],
    "targetAudience": "Primary care physicians and outpatient clinic patients",
    "motivation": "Patients with poor technical literacy often struggle with complex tele-visit app downloads and video permission errors.",
    "objectives": [
      "Provide one-click browser-based video consultations with zero app installation.",
      "Implement automatic audio/video bitrate downscaling when cellular connection degrades.",
      "Provide in-call secure photo sharing for dermatological lesion assessment."
    ],
    "functionalRequirements": [
      "Virtual waiting room with real-time queue position indicators.",
      "Encrypted WebRTC peer video room with screen-sharing and high-res snapshot tools.",
      "Automated clinical visit summary generated from in-call speech transcription."
    ],
    "constraints": "HIPAA-compliant signaling architecture; audio continues without drop during video freeze.",
    "expectedOutcome": "Working doctor-patient video room with waiting room triage, screen sharing, and post-call notes.",
    "acceptanceCriteria": [
      "Connects video call between two devices with fallback to audio-only on bandwidth restriction."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Call Resilience & Quality",
        "weight": 40,
        "description": "Smooth WebRTC negotiation, ICE restart, and reconnection."
      },
      {
        "criterion": "Clinical Tool Integration",
        "weight": 35,
        "description": "In-call photo annotation and post-visit summary."
      },
      {
        "criterion": "Simplicity & Accessibility",
        "weight": 25,
        "description": "Ease of use for non-technical patients."
      }
    ],
    "recommendedTechnologies": [
      "WebRTC",
      "Socket.io",
      "React",
      "Node.js",
      "Tailwind CSS"
    ],
    "estimatedScope": "36 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_web_07",
    "code": "WEB-07",
    "title": "Interactive High-Throughput Real-Time Sports Analytics Dashboard",
    "summary": "A streaming telemetry dashboard rendering live player positional tracking, spatial heatmaps, and event probability meters at 60 FPS.",
    "description": "A streaming telemetry dashboard rendering live player positional tracking, spatial heatmaps, and event probability meters at 60 FPS.\n\nProblem Context & Motivation:\nModern sports sensors generate thousands of telemetry points per second that crash standard web DOM chart renderers.\n\nObjectives:\n- Render 22+ player coordinates and ball trajectories on a 2D pitch using WebGL/Canvas at 60 FPS.\n- Calculate live expected goals (xG) and pass completion probabilities on streaming tick data.\n- Support scrubber playback allowing coaches to rewind and analyze tactical formations.\n\nFunctional Requirements:\n- High-throughput WebSocket consumer handling 50+ event messages per second.\n- Virtual pitch renderer with vector trails, player speed gauges, and tactical zones.\n- Interactive time-scrubber with bookmarking of key tactical moments.\n\nConstraints:\nBrowser memory consumption remains flat under continuous 2-hour streaming simulation.\n\nExpected Deliverables:\nInteractive sports dashboard streaming simulated live game telemetry with buttery-smooth 60 FPS visuals.",
    "domain": "Web and Mobile Development",
    "category": "Web and Mobile Development",
    "difficulty": "hard",
    "requiredSkills": [
      "Canvas / WebGL",
      "WebSockets",
      "Data Virtualization",
      "React",
      "TypeScript"
    ],
    "tags": [
      "Sports Analytics",
      "Streaming Data",
      "WebGL",
      "Data Visualization"
    ],
    "targetAudience": "Professional sports coaches, broadcast analysts, and esports teams",
    "motivation": "Modern sports sensors generate thousands of telemetry points per second that crash standard web DOM chart renderers.",
    "objectives": [
      "Render 22+ player coordinates and ball trajectories on a 2D pitch using WebGL/Canvas at 60 FPS.",
      "Calculate live expected goals (xG) and pass completion probabilities on streaming tick data.",
      "Support scrubber playback allowing coaches to rewind and analyze tactical formations."
    ],
    "functionalRequirements": [
      "High-throughput WebSocket consumer handling 50+ event messages per second.",
      "Virtual pitch renderer with vector trails, player speed gauges, and tactical zones.",
      "Interactive time-scrubber with bookmarking of key tactical moments."
    ],
    "constraints": "Browser memory consumption remains flat under continuous 2-hour streaming simulation.",
    "expectedOutcome": "Interactive sports dashboard streaming simulated live game telemetry with buttery-smooth 60 FPS visuals.",
    "acceptanceCriteria": [
      "Renders 10,000 historical position points without frame rate dropping below 55 FPS."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Rendering Performance",
        "weight": 45,
        "description": "Sustained high frame rates and low DOM overhead using Canvas/WebGL."
      },
      {
        "criterion": "Analytical Depth",
        "weight": 30,
        "description": "Actionable metrics (xG, velocity vectors, pressing intensity)."
      },
      {
        "criterion": "Interactive Scrubber UX",
        "weight": 25,
        "description": "Fluid timeline rewinding and tactical annotation tools."
      }
    ],
    "recommendedTechnologies": [
      "HTML5 Canvas / PixiJS",
      "React",
      "TypeScript",
      "WebSockets",
      "Tailwind CSS"
    ],
    "estimatedScope": "36 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_web_08",
    "code": "WEB-08",
    "title": "Decentralized Peer-to-Peer Large File Streaming & Transfer PWA",
    "summary": "A browser-to-browser large file transfer utility using WebRTC data channels with chunked resumption and end-to-end encryption.",
    "description": "A browser-to-browser large file transfer utility using WebRTC data channels with chunked resumption and end-to-end encryption.\n\nProblem Context & Motivation:\nCloud storage services impose file size limits, slow upload/download double-hops, and costly subscription tiers.\n\nObjectives:\n- Stream gigabyte-sized files directly between peers with zero intermediary server storage.\n- Chunk files into memory-efficient blocks using the Web Streams API to prevent browser tab crashes.\n- Enable automatic chunk re-requesting and transfer resumption upon packet loss.\n\nFunctional Requirements:\n- Drag-and-drop file uploader generating one-time short links or QR codes.\n- Real-time bidirectional transfer speedometers and chunk delivery visualizers.\n- End-to-end encryption key exchanged via URL hash fragment.\n\nConstraints:\nCan transfer 2GB+ files on devices with only 4GB RAM without out-of-memory errors.\n\nExpected Deliverables:\nWeb application transferring large files directly between two devices at maximum local network throughput.",
    "domain": "Web and Mobile Development",
    "category": "Web and Mobile Development",
    "difficulty": "medium",
    "requiredSkills": [
      "WebRTC Data Channels",
      "Web Streams API",
      "WebCrypto",
      "PWA",
      "React"
    ],
    "tags": [
      "P2P",
      "File Transfer",
      "WebRTC",
      "Privacy"
    ],
    "targetAudience": "Videographers, game developers, and professionals sharing multi-gigabyte raw files",
    "motivation": "Cloud storage services impose file size limits, slow upload/download double-hops, and costly subscription tiers.",
    "objectives": [
      "Stream gigabyte-sized files directly between peers with zero intermediary server storage.",
      "Chunk files into memory-efficient blocks using the Web Streams API to prevent browser tab crashes.",
      "Enable automatic chunk re-requesting and transfer resumption upon packet loss."
    ],
    "functionalRequirements": [
      "Drag-and-drop file uploader generating one-time short links or QR codes.",
      "Real-time bidirectional transfer speedometers and chunk delivery visualizers.",
      "End-to-end encryption key exchanged via URL hash fragment."
    ],
    "constraints": "Can transfer 2GB+ files on devices with only 4GB RAM without out-of-memory errors.",
    "expectedOutcome": "Web application transferring large files directly between two devices at maximum local network throughput.",
    "acceptanceCriteria": [
      "Transfers a multi-gigabyte file between two browsers and verifies SHA-256 checksum match."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Transfer Reliability & Throughput",
        "weight": 45,
        "description": "Transfer speed, chunking efficiency, and error recovery."
      },
      {
        "criterion": "Memory Management",
        "weight": 30,
        "description": "Efficient streaming without ballooning browser memory."
      },
      {
        "criterion": "Security & Clean UX",
        "weight": 25,
        "description": "Zero server storage and transparent cryptographic verification."
      }
    ],
    "recommendedTechnologies": [
      "WebRTC",
      "Streams API",
      "WebCrypto",
      "React",
      "TypeScript"
    ],
    "estimatedScope": "36 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_web_09",
    "code": "WEB-09",
    "title": "Zero-Trust Identity-Aware Developer Portal with API Playground",
    "summary": "An interactive API documentation and testing portal that enforces fine-grained OAuth2/mTLS scopes with live mocking and code generators.",
    "description": "An interactive API documentation and testing portal that enforces fine-grained OAuth2/mTLS scopes with live mocking and code generators.\n\nProblem Context & Motivation:\nOutdated static API docs cause integration errors and encourage developers to share insecure super-admin keys.\n\nObjectives:\n- Parse OpenAPI 3.1 specifications into interactive documentation pages.\n- Provide a secure sandbox API playground executing live requests with PKCE authorization.\n- Generate idiomatic client SDK snippets in 6+ languages (cURL, Python, TS, Go, Java, Rust).\n\nFunctional Requirements:\n- OpenAPI spec uploader and real-time schema validation.\n- Interactive request builder with dynamic header injection and body parameter inputs.\n- Mock server toggle simulating edge error responses (429 rate limits, 503 maintenance).\n\nConstraints:\nNever logs or persists user secret keys in frontend state or analytics.\n\nExpected Deliverables:\nPolished developer portal with live interactive API playground and multi-language code generators.",
    "domain": "Web and Mobile Development",
    "category": "Web and Mobile Development",
    "difficulty": "medium",
    "requiredSkills": [
      "OpenAPI / Swagger",
      "OAuth2 / PKCE",
      "React",
      "TypeScript",
      "Node.js"
    ],
    "tags": [
      "DevTools",
      "API Management",
      "Zero Trust",
      "Security"
    ],
    "targetAudience": "API platform teams and third-party developer ecosystems",
    "motivation": "Outdated static API docs cause integration errors and encourage developers to share insecure super-admin keys.",
    "objectives": [
      "Parse OpenAPI 3.1 specifications into interactive documentation pages.",
      "Provide a secure sandbox API playground executing live requests with PKCE authorization.",
      "Generate idiomatic client SDK snippets in 6+ languages (cURL, Python, TS, Go, Java, Rust)."
    ],
    "functionalRequirements": [
      "OpenAPI spec uploader and real-time schema validation.",
      "Interactive request builder with dynamic header injection and body parameter inputs.",
      "Mock server toggle simulating edge error responses (429 rate limits, 503 maintenance)."
    ],
    "constraints": "Never logs or persists user secret keys in frontend state or analytics.",
    "expectedOutcome": "Polished developer portal with live interactive API playground and multi-language code generators.",
    "acceptanceCriteria": [
      "Executes live sandbox API calls and reflects schema changes instantly."
    ],
    "evaluationCriteria": [
      {
        "criterion": "API Playground Usability",
        "weight": 40,
        "description": "Ease of configuring headers, auth, and request bodies."
      },
      {
        "criterion": "SDK Generation Quality",
        "weight": 35,
        "description": "Accuracy and idiomatic style of multi-language code snippets."
      },
      {
        "criterion": "Design & Developer Experience",
        "weight": 25,
        "description": "Clean modern developer documentation aesthetics."
      }
    ],
    "recommendedTechnologies": [
      "React",
      "TypeScript",
      "Tailwind CSS",
      "Monaco Editor",
      "Express"
    ],
    "estimatedScope": "36 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_web_10",
    "code": "WEB-10",
    "title": "Spatial Audio Virtual Coworking Space for Remote Engineering Teams",
    "summary": "A 2D proximity-based interactive virtual office where team members can talk naturally using WebRTC spatial stereo positioning.",
    "description": "A 2D proximity-based interactive virtual office where team members can talk naturally using WebRTC spatial stereo positioning.\n\nProblem Context & Motivation:\nAll-day video calls cause Zoom fatigue, while Slack text channels lack serendipitous watercooler technical conversations.\n\nObjectives:\n- Render a 2D pixel-art or vector floorplan where user avatars move with keyboard arrows.\n- Modulate WebRTC audio volume and stereo panning dynamically based on Euclidean distance between avatars.\n- Create private meeting zones (whiteboard tables) that isolate audio from passing coworkers.\n\nFunctional Requirements:\n- 2D interactive virtual office canvas with customizable desk zones and breakrooms.\n- Binaural 3D audio engine adjusting sound orientation in real-time.\n- In-room screen sharing and collaborative sticky note whiteboard.\n\nConstraints:\nSupports 30+ simultaneous moving avatars in one room with < 5% CPU overhead.\n\nExpected Deliverables:\nInteractive multiplayer virtual office where users walk close to each other to hear voices naturally fade in.",
    "domain": "Web and Mobile Development",
    "category": "Web and Mobile Development",
    "difficulty": "hard",
    "requiredSkills": [
      "Web Audio API (PannerNode)",
      "WebSockets",
      "Canvas / Phaser",
      "WebRTC",
      "React"
    ],
    "tags": [
      "Remote Work",
      "Spatial Audio",
      "WebRTC",
      "Collaboration"
    ],
    "targetAudience": "Distributed engineering teams experiencing remote work isolation",
    "motivation": "All-day video calls cause Zoom fatigue, while Slack text channels lack serendipitous watercooler technical conversations.",
    "objectives": [
      "Render a 2D pixel-art or vector floorplan where user avatars move with keyboard arrows.",
      "Modulate WebRTC audio volume and stereo panning dynamically based on Euclidean distance between avatars.",
      "Create private meeting zones (whiteboard tables) that isolate audio from passing coworkers."
    ],
    "functionalRequirements": [
      "2D interactive virtual office canvas with customizable desk zones and breakrooms.",
      "Binaural 3D audio engine adjusting sound orientation in real-time.",
      "In-room screen sharing and collaborative sticky note whiteboard."
    ],
    "constraints": "Supports 30+ simultaneous moving avatars in one room with < 5% CPU overhead.",
    "expectedOutcome": "Interactive multiplayer virtual office where users walk close to each other to hear voices naturally fade in.",
    "acceptanceCriteria": [
      "Audio volume smoothly attenuates according to distance; isolates conversations in meeting rooms."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Spatial Audio Implementation",
        "weight": 40,
        "description": "Mathematical accuracy and smoothness of Web Audio PannerNode."
      },
      {
        "criterion": "Multiplayer Synchronization",
        "weight": 35,
        "description": "Low latency avatar movement interpolation via WebSockets."
      },
      {
        "criterion": "Office Interaction Features",
        "weight": 25,
        "description": "Private desk zones, screen sharing, and whiteboard tools."
      }
    ],
    "recommendedTechnologies": [
      "Web Audio API",
      "Phaser.js / Canvas",
      "Socket.io",
      "PeerJS / WebRTC",
      "React"
    ],
    "estimatedScope": "48 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_web_11",
    "code": "WEB-11",
    "title": "Dynamic Form Engine with Visual Rule Builder and Audit Logging",
    "summary": "A low-code enterprise form builder that evaluates complex conditional validation trees in JSON schema with full immutable audit history.",
    "description": "A low-code enterprise form builder that evaluates complex conditional validation trees in JSON schema with full immutable audit history.\n\nProblem Context & Motivation:\nEngineers waste sprint cycles manually coding complex government and insurance multi-step forms with dynamic branching.\n\nObjectives:\n- Provide a visual drag-and-drop form builder with multi-page branching logic.\n- Compile visual rules into deterministic, portable JSON Schema + Zod validators.\n- Render generated forms with accessible keyboard controls, autosave, and field change audit trails.\n\nFunctional Requirements:\n- Visual palette of 15+ form components (text, date, nested tables, signature, file upload).\n- Condition builder enabling dynamic show/hide, required-if, and computed values.\n- Preview mode with real-time JSON schema export and mobile responsiveness testing.\n\nConstraints:\nForm rendering engine handles 100+ dynamic fields without keystroke input lag.\n\nExpected Deliverables:\nEnterprise form management studio with visual drag-and-drop builder, previewer, and runtime engine.",
    "domain": "Web and Mobile Development",
    "category": "Web and Mobile Development",
    "difficulty": "medium",
    "requiredSkills": [
      "JSON Schema",
      "React Hook Form",
      "Zod",
      "TypeScript",
      "Tailwind CSS"
    ],
    "tags": [
      "Enterprise",
      "Low-Code",
      "Forms",
      "Developer Productivity"
    ],
    "targetAudience": "Internal operations teams and enterprise workflow designers",
    "motivation": "Engineers waste sprint cycles manually coding complex government and insurance multi-step forms with dynamic branching.",
    "objectives": [
      "Provide a visual drag-and-drop form builder with multi-page branching logic.",
      "Compile visual rules into deterministic, portable JSON Schema + Zod validators.",
      "Render generated forms with accessible keyboard controls, autosave, and field change audit trails."
    ],
    "functionalRequirements": [
      "Visual palette of 15+ form components (text, date, nested tables, signature, file upload).",
      "Condition builder enabling dynamic show/hide, required-if, and computed values.",
      "Preview mode with real-time JSON schema export and mobile responsiveness testing."
    ],
    "constraints": "Form rendering engine handles 100+ dynamic fields without keystroke input lag.",
    "expectedOutcome": "Enterprise form management studio with visual drag-and-drop builder, previewer, and runtime engine.",
    "acceptanceCriteria": [
      "Builds complex branching form visually; exported JSON schema validates successfully."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Form Engine Flexibility",
        "weight": 40,
        "description": "Expressiveness of conditional rules and cross-field validation."
      },
      {
        "criterion": "Builder User Experience",
        "weight": 35,
        "description": "Fluid drag-and-drop reordering and property inspectors."
      },
      {
        "criterion": "Performance & Accessibility",
        "weight": 25,
        "description": "Zero input latency on complex forms and full ARIA support."
      }
    ],
    "recommendedTechnologies": [
      "React",
      "TypeScript",
      "Dnd Kit",
      "React Hook Form",
      "Tailwind CSS"
    ],
    "estimatedScope": "36 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_web_12",
    "code": "WEB-12",
    "title": "Battery-Optimized GPS Tracking & Geofencing SDK for Delivery Fleets",
    "summary": "A mobile web library and monitoring console that intelligently throttles location pings based on motion sensors to save courier phone batteries.",
    "description": "A mobile web library and monitoring console that intelligently throttles location pings based on motion sensors to save courier phone batteries.\n\nProblem Context & Motivation:\nContinuous high-accuracy GPS tracking drains delivery driver smartphone batteries within 3 hours, causing missed drop-offs.\n\nObjectives:\n- Use device accelerometer to detect standstill and power down high-accuracy GPS polling.\n- Implement polygon geofencing that alerts dispatchers when couriers enter/exit delivery zones.\n- Buffer location breadcrumbs during tunnel network outages and flush upon reconnection.\n\nFunctional Requirements:\n- Driver mobile web view with battery level meter and shift tracking toggle.\n- Dynamic polling frequency algorithm (stationary: 60s, moving: 5s).\n- Fleet manager map showing live courier locations, battery status, and geofence alerts.\n\nConstraints:\nReduces battery consumption by > 40% compared to raw continuous GPS polling.\n\nExpected Deliverables:\nMobile web driver tracking client and central dispatch map console with simulated battery telemetry.",
    "domain": "Web and Mobile Development",
    "category": "Web and Mobile Development",
    "difficulty": "hard",
    "requiredSkills": [
      "Geolocation API",
      "DeviceMotion API",
      "Web Workers",
      "Leaflet",
      "React"
    ],
    "tags": [
      "Mobile Web",
      "Geospatial",
      "Battery Optimization",
      "Logistics"
    ],
    "targetAudience": "Gig-economy delivery drivers and fleet dispatch managers",
    "motivation": "Continuous high-accuracy GPS tracking drains delivery driver smartphone batteries within 3 hours, causing missed drop-offs.",
    "objectives": [
      "Use device accelerometer to detect standstill and power down high-accuracy GPS polling.",
      "Implement polygon geofencing that alerts dispatchers when couriers enter/exit delivery zones.",
      "Buffer location breadcrumbs during tunnel network outages and flush upon reconnection."
    ],
    "functionalRequirements": [
      "Driver mobile web view with battery level meter and shift tracking toggle.",
      "Dynamic polling frequency algorithm (stationary: 60s, moving: 5s).",
      "Fleet manager map showing live courier locations, battery status, and geofence alerts."
    ],
    "constraints": "Reduces battery consumption by > 40% compared to raw continuous GPS polling.",
    "expectedOutcome": "Mobile web driver tracking client and central dispatch map console with simulated battery telemetry.",
    "acceptanceCriteria": [
      "Demonstrates dynamic throttling transition between stationary and walking/driving speeds."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Battery Optimization Algorithm",
        "weight": 40,
        "description": "Effective sensor fusion between accelerometer and GPS polling."
      },
      {
        "criterion": "Geofencing Accuracy",
        "weight": 35,
        "description": "Reliable polygon intersection detection with low false alerts."
      },
      {
        "criterion": "Fleet Management UI",
        "weight": 25,
        "description": "Clean map visualization with vehicle telemetry."
      }
    ],
    "recommendedTechnologies": [
      "HTML5 Geolocation",
      "DeviceOrientation API",
      "Leaflet",
      "React",
      "Node.js"
    ],
    "estimatedScope": "36 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_web_13",
    "code": "WEB-13",
    "title": "Cross-Device Low-Latency Whiteboard with Canvas Virtualization",
    "summary": "A high-performance infinite canvas whiteboard supporting smooth stylus drawing, shape recognition, and multi-user collaborative sync.",
    "description": "A high-performance infinite canvas whiteboard supporting smooth stylus drawing, shape recognition, and multi-user collaborative sync.\n\nProblem Context & Motivation:\nCollaborative whiteboards lag and stutter when boards grow past a few thousand vector objects.\n\nObjectives:\n- Implement quadtree spatial partitioning to only render objects visible in the active viewport.\n- Process high-rate stylus PointerEvents with Catmull-Rom spline smoothing for natural ink feeling.\n- Synchronize canvas strokes across multiple connected clients with sub-50ms latency.\n\nFunctional Requirements:\n- Infinite canvas with smooth panning, zooming, and mini-map navigation.\n- Tools for freehand ink, geometric shapes, sticky notes, and text cards.\n- Collaborative live cursors showing teammate names and selections.\n\nConstraints:\nMaintains 60 FPS scrolling on canvases with over 20,000 active vector objects.\n\nExpected Deliverables:\nInfinite collaborative whiteboard supporting thousands of elements with smooth multi-user cursor tracking.",
    "domain": "Web and Mobile Development",
    "category": "Web and Mobile Development",
    "difficulty": "hard",
    "requiredSkills": [
      "Canvas Virtualization",
      "Quadtrees",
      "WebSockets",
      "Pointer Events",
      "TypeScript"
    ],
    "tags": [
      "Collaboration",
      "Canvas",
      "Infinite Canvas",
      "Performance"
    ],
    "targetAudience": "Software architects, educators, and design sprint teams",
    "motivation": "Collaborative whiteboards lag and stutter when boards grow past a few thousand vector objects.",
    "objectives": [
      "Implement quadtree spatial partitioning to only render objects visible in the active viewport.",
      "Process high-rate stylus PointerEvents with Catmull-Rom spline smoothing for natural ink feeling.",
      "Synchronize canvas strokes across multiple connected clients with sub-50ms latency."
    ],
    "functionalRequirements": [
      "Infinite canvas with smooth panning, zooming, and mini-map navigation.",
      "Tools for freehand ink, geometric shapes, sticky notes, and text cards.",
      "Collaborative live cursors showing teammate names and selections."
    ],
    "constraints": "Maintains 60 FPS scrolling on canvases with over 20,000 active vector objects.",
    "expectedOutcome": "Infinite collaborative whiteboard supporting thousands of elements with smooth multi-user cursor tracking.",
    "acceptanceCriteria": [
      "Renders 20,000 shapes with smooth 60 FPS zoom and pan; syncs strokes in real time."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Virtualization & Performance",
        "weight": 45,
        "description": "Spatial index efficiency and 60 FPS rendering under heavy object loads."
      },
      {
        "criterion": "Drawing Feel & Input Latency",
        "weight": 30,
        "description": "Natural curve smoothing and low-latency stroke response."
      },
      {
        "criterion": "Collaboration Polish",
        "weight": 25,
        "description": "Teammate presence cursors and conflict-free multi-selection."
      }
    ],
    "recommendedTechnologies": [
      "HTML5 Canvas",
      "TypeScript",
      "WebSockets",
      "React",
      "Zustand"
    ],
    "estimatedScope": "48 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_web_14",
    "code": "WEB-14",
    "title": "Carbon-Aware Web Browser Extension & Page Asset Optimizer",
    "summary": "A browser extension that measures the kilowatt-hour energy footprint of web pages and automatically blocks carbon-intensive media.",
    "description": "A browser extension that measures the kilowatt-hour energy footprint of web pages and automatically blocks carbon-intensive media.\n\nProblem Context & Motivation:\nData centers powering the internet produce over 3.7% of global greenhouse emissions, driven by unoptimized video and heavy scripts.\n\nObjectives:\n- Inspect network resource transfers to calculate estimated carbon emissions per page visit.\n- Provide an 'Eco-Mode' that automatically pauses autoplay video and loads compressed AVIF/WebP alternatives.\n- Generate a breakdown audit showing developers which assets contribute the highest carbon footprint.\n\nFunctional Requirements:\n- Browser popup showing real-time grams of CO2 emitted by the active tab.\n- One-click Eco-Mode toggle applying CSS/JS optimizations to strip heavy video ads and trackers.\n- Leaderboard of cleanest vs. most polluting sites visited during the week.\n\nConstraints:\nExtension CPU overhead must not exceed 0.5% of browser usage.\n\nExpected Deliverables:\nFunctional browser extension that accurately estimates page carbon footprint and applies automated green savings.",
    "domain": "Web and Mobile Development",
    "category": "Web and Mobile Development",
    "difficulty": "medium",
    "requiredSkills": [
      "WebExtension API",
      "Performance API",
      "Green Software",
      "React",
      "TypeScript"
    ],
    "tags": [
      "Green Computing",
      "Sustainability",
      "Browser Extension",
      "Web Performance"
    ],
    "targetAudience": "Environmentally conscious web users and sustainable web developers",
    "motivation": "Data centers powering the internet produce over 3.7% of global greenhouse emissions, driven by unoptimized video and heavy scripts.",
    "objectives": [
      "Inspect network resource transfers to calculate estimated carbon emissions per page visit.",
      "Provide an 'Eco-Mode' that automatically pauses autoplay video and loads compressed AVIF/WebP alternatives.",
      "Generate a breakdown audit showing developers which assets contribute the highest carbon footprint."
    ],
    "functionalRequirements": [
      "Browser popup showing real-time grams of CO2 emitted by the active tab.",
      "One-click Eco-Mode toggle applying CSS/JS optimizations to strip heavy video ads and trackers.",
      "Leaderboard of cleanest vs. most polluting sites visited during the week."
    ],
    "constraints": "Extension CPU overhead must not exceed 0.5% of browser usage.",
    "expectedOutcome": "Functional browser extension that accurately estimates page carbon footprint and applies automated green savings.",
    "acceptanceCriteria": [
      "Calculates page carbon based on Sustainable Web Design model; successfully blocks heavy media in Eco-Mode."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Carbon Estimation Rigor",
        "weight": 40,
        "description": "Methodological alignment with Sustainable Web Design standards."
      },
      {
        "criterion": "Eco-Mode Optimization",
        "weight": 35,
        "description": "Tangible reduction in transferred bytes without breaking page layouts."
      },
      {
        "criterion": "Extension UX & Education",
        "weight": 25,
        "description": "Clarity of visualizations and actionable developer tips."
      }
    ],
    "recommendedTechnologies": [
      "WebExtension API",
      "React",
      "TypeScript",
      "Chart.js",
      "Tailwind CSS"
    ],
    "estimatedScope": "24-36 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_web_15",
    "code": "WEB-15",
    "title": "Unified Multi-Platform Social Inbox for Small Business Customer Support",
    "summary": "An omnichannel customer inbox unifying WhatsApp, Instagram DM, email, and live chat into a single queue with automated AI replies.",
    "description": "An omnichannel customer inbox unifying WhatsApp, Instagram DM, email, and live chat into a single queue with automated AI replies.\n\nProblem Context & Motivation:\nSmall merchants lose sales by juggling 5 separate messaging apps and failing to reply to inquiries within 10 minutes.\n\nObjectives:\n- Aggregate incoming customer messages across channels into one unified ticket stream.\n- Detect customer sentiment and automatically draft context-aware response suggestions.\n- Support team collision detection preventing two agents from replying to the same customer simultaneously.\n\nFunctional Requirements:\n- Three-column inbox view (conversation list, chat transcript, customer profile).\n- Channel badge indicator (WhatsApp, Email, Instagram, Web Chat).\n- Quick-reply snippets and agent collision warning banner.\n\nConstraints:\nInbound message webhook ingestion and UI update within 1 second.\n\nExpected Deliverables:\nResponsive multi-channel support inbox with live incoming message simulation and draft suggestions.",
    "domain": "Web and Mobile Development",
    "category": "Web and Mobile Development",
    "difficulty": "medium",
    "requiredSkills": [
      "Webhooks",
      "React",
      "Node.js",
      "Tailwind CSS",
      "REST APIs"
    ],
    "tags": [
      "SaaS",
      "Customer Support",
      "Omnichannel",
      "Productivity"
    ],
    "targetAudience": "Small business owners and customer support teams",
    "motivation": "Small merchants lose sales by juggling 5 separate messaging apps and failing to reply to inquiries within 10 minutes.",
    "objectives": [
      "Aggregate incoming customer messages across channels into one unified ticket stream.",
      "Detect customer sentiment and automatically draft context-aware response suggestions.",
      "Support team collision detection preventing two agents from replying to the same customer simultaneously."
    ],
    "functionalRequirements": [
      "Three-column inbox view (conversation list, chat transcript, customer profile).",
      "Channel badge indicator (WhatsApp, Email, Instagram, Web Chat).",
      "Quick-reply snippets and agent collision warning banner."
    ],
    "constraints": "Inbound message webhook ingestion and UI update within 1 second.",
    "expectedOutcome": "Responsive multi-channel support inbox with live incoming message simulation and draft suggestions.",
    "acceptanceCriteria": [
      "Unifies messages from multiple mock channels; demonstrates agent typing and collision prevention."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Omnichannel Architecture",
        "weight": 40,
        "description": "Clean abstraction unifying disparate message payloads."
      },
      {
        "criterion": "Agent Efficiency Tools",
        "weight": 35,
        "description": "Collision warnings, canned responses, and keyboard shortcuts."
      },
      {
        "criterion": "Interface Polish",
        "weight": 25,
        "description": "Modern, clutter-free customer support workspace."
      }
    ],
    "recommendedTechnologies": [
      "React",
      "Node.js / Express",
      "Socket.io",
      "Tailwind CSS",
      "Zustand"
    ],
    "estimatedScope": "36 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_sec_01",
    "code": "SEC-01",
    "title": "Automated Software Supply Chain SBOM Vulnerability Auditor",
    "summary": "An automated pipeline that parses CycloneDX/SPDX Software Bill of Materials (SBOM), maps transitive dependencies, and audits known CVEs.",
    "description": "An automated pipeline that parses CycloneDX/SPDX Software Bill of Materials (SBOM), maps transitive dependencies, and audits known CVEs.\n\nProblem Context & Motivation:\nAttacks targeting open-source dependencies (e.g. Log4j, XZ Utils) bypass perimeter defenses by infiltrating trusted vendor packages.\n\nObjectives:\n- Parse SPDX and CycloneDX standard SBOM files from npm, PyPI, and Docker builds.\n- Query live vulnerability feeds (NVD, GitHub Advisory Database, OSV) for known exploits.\n- Identify critical unpatched components and suggest safe upgrade paths.\n\nFunctional Requirements:\n- Drag-and-drop SBOM JSON/XML file parser.\n- Interactive dependency tree highlighting vulnerable packages in red.\n- Automated patch recommendation engine calculating minimal version bumps.\n\nConstraints:\nZero false positives on standard OWASP benchmark test dependencies.\n\nExpected Deliverables:\nWeb application analyzing SBOM files with interactive dependency visualizer and downloadable compliance report.",
    "domain": "Cybersecurity",
    "category": "Cybersecurity",
    "difficulty": "medium",
    "requiredSkills": [
      "SBOM",
      "CVE Databases",
      "Node.js",
      "Python",
      "React"
    ],
    "tags": [
      "Supply Chain",
      "DevSecOps",
      "SBOM",
      "AppSec"
    ],
    "targetAudience": "DevSecOps engineers and enterprise software compliance auditors",
    "motivation": "Attacks targeting open-source dependencies (e.g. Log4j, XZ Utils) bypass perimeter defenses by infiltrating trusted vendor packages.",
    "objectives": [
      "Parse SPDX and CycloneDX standard SBOM files from npm, PyPI, and Docker builds.",
      "Query live vulnerability feeds (NVD, GitHub Advisory Database, OSV) for known exploits.",
      "Identify critical unpatched components and suggest safe upgrade paths."
    ],
    "functionalRequirements": [
      "Drag-and-drop SBOM JSON/XML file parser.",
      "Interactive dependency tree highlighting vulnerable packages in red.",
      "Automated patch recommendation engine calculating minimal version bumps."
    ],
    "constraints": "Zero false positives on standard OWASP benchmark test dependencies.",
    "expectedOutcome": "Web application analyzing SBOM files with interactive dependency visualizer and downloadable compliance report.",
    "acceptanceCriteria": [
      "Accurately maps vulnerable transitive dependencies and generates valid CycloneDX patched output."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Vulnerability Mapping Accuracy",
        "weight": 40,
        "description": "Precision against authoritative CVE advisories."
      },
      {
        "criterion": "Dependency Graph Visualization",
        "weight": 35,
        "description": "Visual clarity of complex deep dependency trees."
      },
      {
        "criterion": "Remediation Guidance",
        "weight": 25,
        "description": "Actionable upgrade steps that minimize breaking changes."
      }
    ],
    "recommendedTechnologies": [
      "Node.js",
      "Python",
      "React",
      "D3.js",
      "OSV API"
    ],
    "estimatedScope": "36 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_sec_02",
    "code": "SEC-02",
    "title": "Honeytoken & Decoy Asset Deployment Engine for Active Defense",
    "summary": "An automated active defense system that generates and monitors canary credentials, fake AWS keys, and decoy database records.",
    "description": "An automated active defense system that generates and monitors canary credentials, fake AWS keys, and decoy database records.\n\nProblem Context & Motivation:\nAttackers often dwell inside compromised corporate networks for months before traditional signature intrusion tools sound an alarm.\n\nObjectives:\n- Generate realistic honeytokens (canary AWS API keys, fake DB connection strings, decoy documents).\n- Deploy lures into CI/CD pipelines, git repos, and internal wikis.\n- Trigger instant high-fidelity SOC alerts with attacker IP, user-agent, and geolocation when touched.\n\nFunctional Requirements:\n- Honeytoken generator creating trackable fake credentials.\n- Global webhook listener alerting when decoy keys make unauthenticated API requests.\n- Incident response dashboard displaying attacker intrusion path and forensics.\n\nConstraints:\nZero false positives (since genuine employees have no reason to access honeytokens).\n\nExpected Deliverables:\nActive defense console allowing administrators to seed canary keys and track live simulated intruder access.",
    "domain": "Cybersecurity",
    "category": "Cybersecurity",
    "difficulty": "hard",
    "requiredSkills": [
      "Active Defense",
      "AWS IAM",
      "Webhooks",
      "Threat Intelligence",
      "Python"
    ],
    "tags": [
      "Deception",
      "Threat Detection",
      "Canary Tokens",
      "Cybersecurity"
    ],
    "targetAudience": "Security operations centers (SOC) and enterprise red/blue teams",
    "motivation": "Attackers often dwell inside compromised corporate networks for months before traditional signature intrusion tools sound an alarm.",
    "objectives": [
      "Generate realistic honeytokens (canary AWS API keys, fake DB connection strings, decoy documents).",
      "Deploy lures into CI/CD pipelines, git repos, and internal wikis.",
      "Trigger instant high-fidelity SOC alerts with attacker IP, user-agent, and geolocation when touched."
    ],
    "functionalRequirements": [
      "Honeytoken generator creating trackable fake credentials.",
      "Global webhook listener alerting when decoy keys make unauthenticated API requests.",
      "Incident response dashboard displaying attacker intrusion path and forensics."
    ],
    "constraints": "Zero false positives (since genuine employees have no reason to access honeytokens).",
    "expectedOutcome": "Active defense console allowing administrators to seed canary keys and track live simulated intruder access.",
    "acceptanceCriteria": [
      "Instant alert dispatched within 2 seconds of a decoy credential being queried."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Deception Realism",
        "weight": 40,
        "description": "How convincingly decoy assets mimic production secrets."
      },
      {
        "criterion": "Alert Latency & Forensics",
        "weight": 35,
        "description": "Speed of notification and depth of captured attacker metadata."
      },
      {
        "criterion": "SOC Integration Ease",
        "weight": 25,
        "description": "Exportable webhook formats compatible with SIEM tools."
      }
    ],
    "recommendedTechnologies": [
      "Python",
      "FastAPI",
      "React",
      "Tailwind CSS",
      "GeoIP"
    ],
    "estimatedScope": "36 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_sec_03",
    "code": "SEC-03",
    "title": "Ephemeral Zero-Standing-Privilege Access Management Gateway",
    "summary": "A just-in-time access broker granting temporary, time-bounded, auto-expiring developer permissions to production servers.",
    "description": "A just-in-time access broker granting temporary, time-bounded, auto-expiring developer permissions to production servers.\n\nProblem Context & Motivation:\nPersistent static SSH keys and permanent admin rights are prime targets for credential theft and lateral movement.\n\nObjectives:\n- Replace static credentials with short-lived (e.g. 15-minute) cryptographic access grants.\n- Require peer approval or automated ticketing confirmation before elevation.\n- Record full cryptographic audit trails and terminate sessions immediately upon expiry.\n\nFunctional Requirements:\n- Developer CLI/Web portal requesting temporary server access with justification.\n- Manager Slack/Web approval workflow with one-click authorization.\n- Automated key revocation and session termination timer.\n\nConstraints:\nNo access token can exceed 60 minutes lifetime; cryptographic verification on every request.\n\nExpected Deliverables:\nWorking JIT access portal with approval workflow and automated credential expiration.",
    "domain": "Cybersecurity",
    "category": "Cybersecurity",
    "difficulty": "hard",
    "requiredSkills": [
      "Zero Trust",
      "OAuth / OIDC",
      "SSH Certificates",
      "Go / Node.js",
      "React"
    ],
    "tags": [
      "Zero Trust",
      "IAM",
      "Infrastructure Security",
      "Access Control"
    ],
    "targetAudience": "DevOps engineers and compliance managers enforcing SOC2 compliance",
    "motivation": "Persistent static SSH keys and permanent admin rights are prime targets for credential theft and lateral movement.",
    "objectives": [
      "Replace static credentials with short-lived (e.g. 15-minute) cryptographic access grants.",
      "Require peer approval or automated ticketing confirmation before elevation.",
      "Record full cryptographic audit trails and terminate sessions immediately upon expiry."
    ],
    "functionalRequirements": [
      "Developer CLI/Web portal requesting temporary server access with justification.",
      "Manager Slack/Web approval workflow with one-click authorization.",
      "Automated key revocation and session termination timer."
    ],
    "constraints": "No access token can exceed 60 minutes lifetime; cryptographic verification on every request.",
    "expectedOutcome": "Working JIT access portal with approval workflow and automated credential expiration.",
    "acceptanceCriteria": [
      "Generates ephemeral credential upon approval and proves revocation when timer expires."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Security Architecture",
        "weight": 45,
        "description": "Adherence to Zero Standing Privilege principles and non-tamperable tokens."
      },
      {
        "criterion": "Approval Workflow UX",
        "weight": 30,
        "description": "Frictionless developer request and manager sign-off flow."
      },
      {
        "criterion": "Auditability & Logging",
        "weight": 25,
        "description": "Tamper-evident logs of all elevated session access."
      }
    ],
    "recommendedTechnologies": [
      "Node.js / Go",
      "React",
      "JWT / OIDC",
      "Tailwind CSS",
      "WebSockets"
    ],
    "estimatedScope": "48 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_sec_04",
    "code": "SEC-04",
    "title": "Encrypted DNS Tunneling & C2 Beaconing Behavioral Detector",
    "summary": "A network traffic analysis engine detecting covert command-and-control (C2) communication concealed within DNS over HTTPS (DoH) traffic.",
    "description": "A network traffic analysis engine detecting covert command-and-control (C2) communication concealed within DNS over HTTPS (DoH) traffic.\n\nProblem Context & Motivation:\nMalware increasingly tunnels stolen data and C2 commands through encrypted DoH queries, evading traditional firewalls.\n\nObjectives:\n- Analyze packet timing, entropy, and query length distributions without decrypting payload content.\n- Identify statistical anomalies characteristic of DNS exfiltration and periodic beaconing.\n- Produce real-time alerts pinpointing compromised internal IP addresses.\n\nFunctional Requirements:\n- PCAP file ingestion and live network stream analyzer.\n- Shannon entropy calculator for DNS query domain strings.\n- Interactive timeline showing periodic beaconing frequency spikes.\n\nConstraints:\nProcesses 10,000 queries per second with < 1% false positive rate.\n\nExpected Deliverables:\nNetwork monitoring dashboard detecting simulated DNS exfiltration in live or recorded PCAP streams.",
    "domain": "Cybersecurity",
    "category": "Cybersecurity",
    "difficulty": "hard",
    "requiredSkills": [
      "Packet Analysis",
      "Machine Learning",
      "DNS Protocols",
      "Python",
      "FastAPI"
    ],
    "tags": [
      "Network Security",
      "Threat Hunting",
      "DNS",
      "C2 Detection"
    ],
    "targetAudience": "Threat hunting teams and network security analysts",
    "motivation": "Malware increasingly tunnels stolen data and C2 commands through encrypted DoH queries, evading traditional firewalls.",
    "objectives": [
      "Analyze packet timing, entropy, and query length distributions without decrypting payload content.",
      "Identify statistical anomalies characteristic of DNS exfiltration and periodic beaconing.",
      "Produce real-time alerts pinpointing compromised internal IP addresses."
    ],
    "functionalRequirements": [
      "PCAP file ingestion and live network stream analyzer.",
      "Shannon entropy calculator for DNS query domain strings.",
      "Interactive timeline showing periodic beaconing frequency spikes."
    ],
    "constraints": "Processes 10,000 queries per second with < 1% false positive rate.",
    "expectedOutcome": "Network monitoring dashboard detecting simulated DNS exfiltration in live or recorded PCAP streams.",
    "acceptanceCriteria": [
      "Successfully identifies DNS tunneling tools (e.g. dnscat2, iodine) in benchmark traffic."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Detection Sensitivity",
        "weight": 45,
        "description": "Catching low-throughput trickle exfiltration while ignoring CDN queries."
      },
      {
        "criterion": "Feature Engineering Rigor",
        "weight": 30,
        "description": "Effective use of entropy, n-grams, and timing intervals."
      },
      {
        "criterion": "Analyst Forensics View",
        "weight": 25,
        "description": "Clear packet breakdown and evidence export."
      }
    ],
    "recommendedTechnologies": [
      "Python",
      "Scapy / Pyshark",
      "FastAPI",
      "React",
      "Chart.js"
    ],
    "estimatedScope": "48 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_sec_05",
    "code": "SEC-05",
    "title": "Post-Quantum Cryptographic Migration Assessment Tool",
    "summary": "A source code and certificate scanner that catalogs legacy RSA/ECC cryptographic usage and maps migration paths to NIST PQC standards.",
    "description": "A source code and certificate scanner that catalogs legacy RSA/ECC cryptographic usage and maps migration paths to NIST PQC standards.\n\nProblem Context & Motivation:\nEmerging quantum computers threaten to break classical RSA and Elliptic Curve encryption within the decade.\n\nObjectives:\n- Scan source code repositories and TLS certificates for quantum-vulnerable algorithms (RSA, ECDSA, Diffie-Hellman).\n- Map findings to NIST Post-Quantum Cryptography replacements (ML-KEM/Kyber, ML-DSA/Dilithium).\n- Generate a prioritized migration roadmap based on data sensitivity and operational risk.\n\nFunctional Requirements:\n- Repository scanner detecting cryptographic imports and key length parameters.\n- Quantum risk score calculated from algorithm deprecation urgency.\n- Step-by-step code migration guide showing drop-in PQC algorithm replacements.\n\nConstraints:\nIdentifies hardcoded keys, legacy cipher suites, and weak parameters across multiple languages.\n\nExpected Deliverables:\nAudit dashboard providing a quantum vulnerability inventory and remediation blueprint.",
    "domain": "Cybersecurity",
    "category": "Cybersecurity",
    "difficulty": "medium",
    "requiredSkills": [
      "Cryptography",
      "Static Analysis",
      "NIST PQC (Kyber, Dilithium)",
      "Python",
      "React"
    ],
    "tags": [
      "PQC",
      "Cryptography",
      "Compliance",
      "Security Audit"
    ],
    "targetAudience": "Chief Information Security Officers (CISOs) and infrastructure architects",
    "motivation": "Emerging quantum computers threaten to break classical RSA and Elliptic Curve encryption within the decade.",
    "objectives": [
      "Scan source code repositories and TLS certificates for quantum-vulnerable algorithms (RSA, ECDSA, Diffie-Hellman).",
      "Map findings to NIST Post-Quantum Cryptography replacements (ML-KEM/Kyber, ML-DSA/Dilithium).",
      "Generate a prioritized migration roadmap based on data sensitivity and operational risk."
    ],
    "functionalRequirements": [
      "Repository scanner detecting cryptographic imports and key length parameters.",
      "Quantum risk score calculated from algorithm deprecation urgency.",
      "Step-by-step code migration guide showing drop-in PQC algorithm replacements."
    ],
    "constraints": "Identifies hardcoded keys, legacy cipher suites, and weak parameters across multiple languages.",
    "expectedOutcome": "Audit dashboard providing a quantum vulnerability inventory and remediation blueprint.",
    "acceptanceCriteria": [
      "Detects RSA-2048 and ECC curves in sample codebases and recommends corresponding Kyber/Dilithium equivalents."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Cryptographic Coverage",
        "weight": 40,
        "description": "Thoroughness of algorithm detection across languages."
      },
      {
        "criterion": "PQC Migration Practicality",
        "weight": 35,
        "description": "Correctness of NIST PQC recommendations and performance trade-offs."
      },
      {
        "criterion": "Executive & Technical Reporting",
        "weight": 25,
        "description": "Dual-audience reporting for CISOs and developers."
      }
    ],
    "recommendedTechnologies": [
      "Python",
      "Tree-sitter",
      "React",
      "FastAPI",
      "Tailwind CSS"
    ],
    "estimatedScope": "36 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_sec_06",
    "code": "SEC-06",
    "title": "Real-Time API Shadow Asset & Token Leakage Discovery Scanner",
    "summary": "An automated security scanner that continuously monitors public git commits, pastebins, and package registries for leaked company secrets.",
    "description": "An automated security scanner that continuously monitors public git commits, pastebins, and package registries for leaked company secrets.\n\nProblem Context & Motivation:\nDevelopers accidentally commit private API keys and database credentials to public repositories hundreds of times daily.\n\nObjectives:\n- Execute high-speed regex and entropy scanning on streaming commit feeds.\n- Differentiate real live credentials from fake test fixtures to prevent alert fatigue.\n- Trigger automated key invalidation webhooks to cloud providers.\n\nFunctional Requirements:\n- Live feed consumer scanning git commits for 50+ secret formats (AWS, Stripe, OpenAI).\n- Automated validity checker verifying if discovered token is active without exploiting it.\n- Emergency notification dispatching alerts to affected developers within 30 seconds.\n\nConstraints:\nScan latency < 5 seconds per commit; zero false leaks posted to external services.\n\nExpected Deliverables:\nSecret scanner dashboard demonstrating immediate detection of simulated credential commits.",
    "domain": "Cybersecurity",
    "category": "Cybersecurity",
    "difficulty": "medium",
    "requiredSkills": [
      "Regular Expressions",
      "Entropy Scanning",
      "Webhooks",
      "Node.js",
      "React"
    ],
    "tags": [
      "Secret Scanning",
      "AppSec",
      "Threat Intelligence",
      "Automation"
    ],
    "targetAudience": "Product security teams and corporate threat intelligence units",
    "motivation": "Developers accidentally commit private API keys and database credentials to public repositories hundreds of times daily.",
    "objectives": [
      "Execute high-speed regex and entropy scanning on streaming commit feeds.",
      "Differentiate real live credentials from fake test fixtures to prevent alert fatigue.",
      "Trigger automated key invalidation webhooks to cloud providers."
    ],
    "functionalRequirements": [
      "Live feed consumer scanning git commits for 50+ secret formats (AWS, Stripe, OpenAI).",
      "Automated validity checker verifying if discovered token is active without exploiting it.",
      "Emergency notification dispatching alerts to affected developers within 30 seconds."
    ],
    "constraints": "Scan latency < 5 seconds per commit; zero false leaks posted to external services.",
    "expectedOutcome": "Secret scanner dashboard demonstrating immediate detection of simulated credential commits.",
    "acceptanceCriteria": [
      "Detects high-entropy API tokens in commits and triggers automated revocation webhook."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Detection Accuracy & Speed",
        "weight": 40,
        "description": "Fast identification with low false positive rates."
      },
      {
        "criterion": "Verification Safety",
        "weight": 35,
        "description": "Non-destructive token validity confirmation."
      },
      {
        "criterion": "Incident Escalation",
        "weight": 25,
        "description": "Seamless Slack/email alerting and remediation guide."
      }
    ],
    "recommendedTechnologies": [
      "Node.js",
      "Express",
      "React",
      "WebSockets",
      "Tailwind CSS"
    ],
    "estimatedScope": "36 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_sec_07",
    "code": "SEC-07",
    "title": "Container Runtime Anomaly Detection with eBPF Kernel Probes",
    "summary": "A lightweight Linux container security agent monitoring system calls via eBPF to detect container escape attempts and reverse shells.",
    "description": "A lightweight Linux container security agent monitoring system calls via eBPF to detect container escape attempts and reverse shells.\n\nProblem Context & Motivation:\nTraditional container security relies on slow user-space scanning that fails to catch zero-day privilege escalations and escapes.\n\nObjectives:\n- Attach eBPF probes to kernel syscall tracepoints (execve, connect, ptrace).\n- Detect anomalous behavior (unexpected bash execution in production web pods).\n- Immediately terminate compromised containers and isolate the pod.\n\nFunctional Requirements:\n- eBPF probe telemetry collector capturing container ID and command arguments.\n- Anomaly detection engine flagging interactive shells and unauthorized socket bindings.\n- Web security console displaying live container process trees and incident alerts.\n\nConstraints:\nCPU overhead < 1.5% under peak container workload; zero kernel panics.\n\nExpected Deliverables:\nContainer monitor dashboard capturing simulated reverse shells and container escape attempts.",
    "domain": "Cybersecurity",
    "category": "Cybersecurity",
    "difficulty": "hard",
    "requiredSkills": [
      "eBPF",
      "Linux Kernel",
      "Docker / Kubernetes",
      "C / Go",
      "React"
    ],
    "tags": [
      "Container Security",
      "eBPF",
      "Cloud Native",
      "Intrusion Detection"
    ],
    "targetAudience": "Kubernetes platform engineers and cloud security architects",
    "motivation": "Traditional container security relies on slow user-space scanning that fails to catch zero-day privilege escalations and escapes.",
    "objectives": [
      "Attach eBPF probes to kernel syscall tracepoints (execve, connect, ptrace).",
      "Detect anomalous behavior (unexpected bash execution in production web pods).",
      "Immediately terminate compromised containers and isolate the pod."
    ],
    "functionalRequirements": [
      "eBPF probe telemetry collector capturing container ID and command arguments.",
      "Anomaly detection engine flagging interactive shells and unauthorized socket bindings.",
      "Web security console displaying live container process trees and incident alerts."
    ],
    "constraints": "CPU overhead < 1.5% under peak container workload; zero kernel panics.",
    "expectedOutcome": "Container monitor dashboard capturing simulated reverse shells and container escape attempts.",
    "acceptanceCriteria": [
      "Instantly flags unauthorized `sh` spawned inside a running nginx container."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Kernel Probe Efficiency",
        "weight": 45,
        "description": "Low overhead and stability of eBPF probe programs."
      },
      {
        "criterion": "Threat Detection Coverage",
        "weight": 30,
        "description": "Catching reverse shells, privilege escalations, and namespace escapes."
      },
      {
        "criterion": "Security Console Clarity",
        "weight": 25,
        "description": "Visual process hierarchy and incident timeline."
      }
    ],
    "recommendedTechnologies": [
      "eBPF (C / Go)",
      "Docker",
      "Node.js",
      "React",
      "Tailwind CSS"
    ],
    "estimatedScope": "48 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_sec_08",
    "code": "SEC-08",
    "title": "Phishing Simulation Platform with Context-Aware LLM Lures",
    "summary": "An ethical corporate security training platform that crafts realistic, personalized phishing simulations to educate enterprise employees.",
    "description": "An ethical corporate security training platform that crafts realistic, personalized phishing simulations to educate enterprise employees.\n\nProblem Context & Motivation:\nOver 80% of security breaches begin with human error via phishing emails that generic training templates fail to prepare staff for.\n\nObjectives:\n- Generate role-tailored simulated phishing scenarios (fake vendor invoices, meeting reschedules).\n- Track employee email interaction (opened, clicked link, submitted credentials).\n- Provide immediate 'just-in-time' educational micro-lessons when an employee clicks.\n\nFunctional Requirements:\n- Campaign builder configuring sender aliases, lure templates, and employee groups.\n- Safe landing page that captures clicks without storing sensitive input.\n- Interactive dashboard measuring organizational risk trends and repeat offenders.\n\nConstraints:\nIncludes clear disclaimers; strictly isolated within sandbox test domains.\n\nExpected Deliverables:\nSimulation platform that launches a test email campaign, tracks interactions, and displays training analytics.",
    "domain": "Cybersecurity",
    "category": "Cybersecurity",
    "difficulty": "medium",
    "requiredSkills": [
      "LLMs",
      "Email Protocols",
      "Security Training",
      "React",
      "Node.js"
    ],
    "tags": [
      "Security Awareness",
      "Phishing",
      "Social Engineering",
      "Human Risk"
    ],
    "targetAudience": "Corporate security awareness trainers and internal audit teams",
    "motivation": "Over 80% of security breaches begin with human error via phishing emails that generic training templates fail to prepare staff for.",
    "objectives": [
      "Generate role-tailored simulated phishing scenarios (fake vendor invoices, meeting reschedules).",
      "Track employee email interaction (opened, clicked link, submitted credentials).",
      "Provide immediate 'just-in-time' educational micro-lessons when an employee clicks."
    ],
    "functionalRequirements": [
      "Campaign builder configuring sender aliases, lure templates, and employee groups.",
      "Safe landing page that captures clicks without storing sensitive input.",
      "Interactive dashboard measuring organizational risk trends and repeat offenders."
    ],
    "constraints": "Includes clear disclaimers; strictly isolated within sandbox test domains.",
    "expectedOutcome": "Simulation platform that launches a test email campaign, tracks interactions, and displays training analytics.",
    "acceptanceCriteria": [
      "Sends simulated lure email, records click event safely, and serves instant micro-training."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Simulation Realism & Safety",
        "weight": 40,
        "description": "Convincing scenarios combined with strict ethical safeguards."
      },
      {
        "criterion": "Educational Value",
        "weight": 35,
        "description": "Quality of instant feedback micro-training for employees."
      },
      {
        "criterion": "Campaign Analytics",
        "weight": 25,
        "description": "Departmental risk metrics and click-through tracking."
      }
    ],
    "recommendedTechnologies": [
      "React",
      "Node.js",
      "Express",
      "PostgreSQL / MongoDB",
      "Tailwind CSS"
    ],
    "estimatedScope": "36 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_sec_09",
    "code": "SEC-09",
    "title": "Hardware Cryptographic Token Key Lifecycle & Revocation Manager",
    "summary": "An enterprise management console for FIDO2/WebAuthn hardware security keys automating device enrollment, PIN policies, and emergency revocation.",
    "description": "An enterprise management console for FIDO2/WebAuthn hardware security keys automating device enrollment, PIN policies, and emergency revocation.\n\nProblem Context & Motivation:\nEnterprises struggle to manage the lifecycle of physical security keys, leading to locked-out workers when tokens are misplaced.\n\nObjectives:\n- Enroll and attest hardware WebAuthn keys via browser navigator.credentials API.\n- Enforce mandatory PIN policies and enterprise key attestation verification.\n- Provide emergency one-click key revocation and temporary bypass token workflows.\n\nFunctional Requirements:\n- User self-service portal for registering and testing physical security keys.\n- Admin management dashboard listing all assigned keys and last-used timestamps.\n- Automated lost-device revocation process with identity re-verification.\n\nConstraints:\nStrict WebAuthn attestation validation preventing uncertified rogue hardware tokens.\n\nExpected Deliverables:\nWeb management system demonstrating hardware token enrollment, authentication, and instant revocation.",
    "domain": "Cybersecurity",
    "category": "Cybersecurity",
    "difficulty": "medium",
    "requiredSkills": [
      "WebAuthn",
      "FIDO2",
      "Public Key Cryptography",
      "TypeScript",
      "React"
    ],
    "tags": [
      "WebAuthn",
      "FIDO2",
      "Hardware Security",
      "IAM"
    ],
    "targetAudience": "IT security administrators issuing YubiKeys and FIDO2 tokens to employees",
    "motivation": "Enterprises struggle to manage the lifecycle of physical security keys, leading to locked-out workers when tokens are misplaced.",
    "objectives": [
      "Enroll and attest hardware WebAuthn keys via browser navigator.credentials API.",
      "Enforce mandatory PIN policies and enterprise key attestation verification.",
      "Provide emergency one-click key revocation and temporary bypass token workflows."
    ],
    "functionalRequirements": [
      "User self-service portal for registering and testing physical security keys.",
      "Admin management dashboard listing all assigned keys and last-used timestamps.",
      "Automated lost-device revocation process with identity re-verification."
    ],
    "constraints": "Strict WebAuthn attestation validation preventing uncertified rogue hardware tokens.",
    "expectedOutcome": "Web management system demonstrating hardware token enrollment, authentication, and instant revocation.",
    "acceptanceCriteria": [
      "Successfully registers WebAuthn hardware token, verifies attestation, and revokes access."
    ],
    "evaluationCriteria": [
      {
        "criterion": "WebAuthn Protocol Adherence",
        "weight": 40,
        "description": "Strict standards compliance with FIDO2/WebAuthn specifications."
      },
      {
        "criterion": "Lifecycle Management Polish",
        "weight": 35,
        "description": "Smooth enrollment, PIN management, and lost token recovery."
      },
      {
        "criterion": "Admin Visibility & Auditing",
        "weight": 25,
        "description": "Comprehensive audit logging of all token state changes."
      }
    ],
    "recommendedTechnologies": [
      "@simplewebauthn",
      "TypeScript",
      "React",
      "Express",
      "Tailwind CSS"
    ],
    "estimatedScope": "36 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_sec_10",
    "code": "SEC-10",
    "title": "Cloud Infrastructure Misconfiguration Auto-Remediation Bot",
    "summary": "A continuous cloud compliance watcher that detects open S3 buckets, exposed ports, and unencrypted databases, applying instant self-healing fixes.",
    "description": "A continuous cloud compliance watcher that detects open S3 buckets, exposed ports, and unencrypted databases, applying instant self-healing fixes.\n\nProblem Context & Motivation:\nSimple cloud misconfigurations (e.g. public storage buckets) cause catastrophic enterprise data leaks within minutes of deployment.\n\nObjectives:\n- Ingest cloud configuration telemetry (AWS Config / CloudTrail events).\n- Evaluate security posture against CIS Benchmarks in real time.\n- Execute automated remediation actions (e.g. block public access, revoke 0.0.0.0/0 ingress) within 15 seconds.\n\nFunctional Requirements:\n- Live cloud inventory dashboard with red/yellow/green compliance scorecards.\n- Configurable auto-remediation policies with dry-run preview mode.\n- Rollback capability in case an automated fix impacts production traffic.\n\nConstraints:\nZero unintended destruction of non-offending cloud resources.\n\nExpected Deliverables:\nSecurity console demonstrating automated detection and instant remediation of exposed test resources.",
    "domain": "Cybersecurity",
    "category": "Cybersecurity",
    "difficulty": "hard",
    "requiredSkills": [
      "Cloud Security",
      "Terraform / IaC",
      "AWS / Azure APIs",
      "Python",
      "React"
    ],
    "tags": [
      "Cloud Security",
      "Auto-Remediation",
      "DevSecOps",
      "IaC"
    ],
    "targetAudience": "Cloud security engineers and platform DevOps teams",
    "motivation": "Simple cloud misconfigurations (e.g. public storage buckets) cause catastrophic enterprise data leaks within minutes of deployment.",
    "objectives": [
      "Ingest cloud configuration telemetry (AWS Config / CloudTrail events).",
      "Evaluate security posture against CIS Benchmarks in real time.",
      "Execute automated remediation actions (e.g. block public access, revoke 0.0.0.0/0 ingress) within 15 seconds."
    ],
    "functionalRequirements": [
      "Live cloud inventory dashboard with red/yellow/green compliance scorecards.",
      "Configurable auto-remediation policies with dry-run preview mode.",
      "Rollback capability in case an automated fix impacts production traffic."
    ],
    "constraints": "Zero unintended destruction of non-offending cloud resources.",
    "expectedOutcome": "Security console demonstrating automated detection and instant remediation of exposed test resources.",
    "acceptanceCriteria": [
      "Detects intentionally misconfigured public storage bucket and auto-applies private policy within 10 seconds."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Remediation Speed & Reliability",
        "weight": 45,
        "description": "Fast detection and safe automated correction."
      },
      {
        "criterion": "CIS Benchmark Alignment",
        "weight": 30,
        "description": "Coverage of standard cloud security compliance controls."
      },
      {
        "criterion": "Safety & Rollback Controls",
        "weight": 25,
        "description": "Guardrails preventing production service disruption."
      }
    ],
    "recommendedTechnologies": [
      "Python",
      "Boto3 / Mock AWS",
      "FastAPI",
      "React",
      "Tailwind CSS"
    ],
    "estimatedScope": "48 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_health_01",
    "code": "HEALTH-01",
    "title": "Remote Neonatal Vital Signs Radar & Thermal Tele-Monitoring",
    "summary": "A non-contact vitals monitoring dashboard capturing infant respiration, heart rate, and temperature from contactless sensor streams.",
    "description": "A non-contact vitals monitoring dashboard capturing infant respiration, heart rate, and temperature from contactless sensor streams.\n\nProblem Context & Motivation:\nPremature infants have fragile skin damaged by sticky ECG/pulse-oximeter adhesives, needing contactless alternatives.\n\nObjectives:\n- Process micro-motion video and radar telemetry to extract chest expansion frequency.\n- Calculate instant heart rate and respiratory rate with clinical confidence bounds.\n- Trigger high-priority audio-visual alarms when apnea or bradycardia episodes occur.\n\nFunctional Requirements:\n- Live infant telemetry waveform display (ECG equivalent, respiration curve).\n- Automated apnea detector alerting if breathing halts for > 15 seconds.\n- Historical vitals trend report with exportable pediatric chart format.\n\nConstraints:\nAlert latency under 1 second; zero missed apnea events during test simulation.\n\nExpected Deliverables:\nClinical NICU monitoring dashboard with live vital waveforms and instant audible alert triggers.",
    "domain": "Healthcare and MedTech",
    "category": "Healthcare and MedTech",
    "difficulty": "hard",
    "requiredSkills": [
      "Signal Processing",
      "Computer Vision",
      "IoT",
      "FastAPI",
      "React"
    ],
    "tags": [
      "MedTech",
      "Neonatal",
      "IoT",
      "Telehealth"
    ],
    "targetAudience": "Neonatal intensive care units (NICU) and pediatric home health nurses",
    "motivation": "Premature infants have fragile skin damaged by sticky ECG/pulse-oximeter adhesives, needing contactless alternatives.",
    "objectives": [
      "Process micro-motion video and radar telemetry to extract chest expansion frequency.",
      "Calculate instant heart rate and respiratory rate with clinical confidence bounds.",
      "Trigger high-priority audio-visual alarms when apnea or bradycardia episodes occur."
    ],
    "functionalRequirements": [
      "Live infant telemetry waveform display (ECG equivalent, respiration curve).",
      "Automated apnea detector alerting if breathing halts for > 15 seconds.",
      "Historical vitals trend report with exportable pediatric chart format."
    ],
    "constraints": "Alert latency under 1 second; zero missed apnea events during test simulation.",
    "expectedOutcome": "Clinical NICU monitoring dashboard with live vital waveforms and instant audible alert triggers.",
    "acceptanceCriteria": [
      "Accurately extracts respiration rate from video simulation and triggers alarm on simulated apnea."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Signal Extraction Precision",
        "weight": 45,
        "description": "Accuracy of non-contact vitals against ground truth."
      },
      {
        "criterion": "Critical Event Alerting",
        "weight": 35,
        "description": "Zero-latency apnea and bradycardia alarm triggering."
      },
      {
        "criterion": "Clinical Usability",
        "weight": 20,
        "description": "Uncluttered, high-contrast pediatric nurse station UI."
      }
    ],
    "recommendedTechnologies": [
      "FastAPI",
      "OpenCV",
      "WebSockets",
      "React",
      "Recharts"
    ],
    "estimatedScope": "48 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_health_02",
    "code": "HEALTH-02",
    "title": "Patient Health Record Interoperability Bridge (HL7 FHIR to OpenEHR)",
    "summary": "A bidirectional clinical data translation gateway converting legacy HL7 v2 and FHIR JSON structures into semantic OpenEHR archetypes.",
    "description": "A bidirectional clinical data translation gateway converting legacy HL7 v2 and FHIR JSON structures into semantic OpenEHR archetypes.\n\nProblem Context & Motivation:\nFragmented hospital software silos prevent medical records from following patients across different health networks.\n\nObjectives:\n- Parse FHIR Patient, Observation, and Condition resource bundles.\n- Map clinical data elements to standardized OpenEHR clinical archetypes without data loss.\n- Provide a visual validation workbench highlighting unmapped terminologies (SNOMED, LOINC).\n\nFunctional Requirements:\n- FHIR JSON and HL7 message upload interface with live syntax validation.\n- Interactive side-by-side semantic mapping explorer.\n- RESTful FHIR-compliant conversion endpoint for EHR system integration.\n\nConstraints:\n100% data fidelity on essential patient demographics and clinical medication dosages.\n\nExpected Deliverables:\nInteractive clinical interoperability portal that converts sample FHIR bundles into validated OpenEHR records.",
    "domain": "Healthcare and MedTech",
    "category": "Healthcare and MedTech",
    "difficulty": "hard",
    "requiredSkills": [
      "HL7 FHIR",
      "OpenEHR",
      "Data Mapping",
      "TypeScript",
      "FastAPI"
    ],
    "tags": [
      "Health Informatics",
      "Interoperability",
      "FHIR",
      "Standards"
    ],
    "targetAudience": "Hospital IT systems architects and health technology integrators",
    "motivation": "Fragmented hospital software silos prevent medical records from following patients across different health networks.",
    "objectives": [
      "Parse FHIR Patient, Observation, and Condition resource bundles.",
      "Map clinical data elements to standardized OpenEHR clinical archetypes without data loss.",
      "Provide a visual validation workbench highlighting unmapped terminologies (SNOMED, LOINC)."
    ],
    "functionalRequirements": [
      "FHIR JSON and HL7 message upload interface with live syntax validation.",
      "Interactive side-by-side semantic mapping explorer.",
      "RESTful FHIR-compliant conversion endpoint for EHR system integration."
    ],
    "constraints": "100% data fidelity on essential patient demographics and clinical medication dosages.",
    "expectedOutcome": "Interactive clinical interoperability portal that converts sample FHIR bundles into validated OpenEHR records.",
    "acceptanceCriteria": [
      "Converts FHIR Observation bundles to OpenEHR archetypes while preserving LOINC clinical codes."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Clinical Terminology Mapping",
        "weight": 45,
        "description": "Correct preservation of LOINC, SNOMED CT, and dosage units."
      },
      {
        "criterion": "Standards Compliance",
        "weight": 35,
        "description": "Strict validation against FHIR R4 and OpenEHR schemas."
      },
      {
        "criterion": "Mapping Workbench UX",
        "weight": 20,
        "description": "Clear visualization of mapped vs. unmapped fields."
      }
    ],
    "recommendedTechnologies": [
      "TypeScript",
      "FastAPI",
      "React",
      "Monaco Editor",
      "Tailwind CSS"
    ],
    "estimatedScope": "36 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_health_03",
    "code": "HEALTH-03",
    "title": "AI-Assisted Pharmacovigilance & Drug Adverse Event Miner",
    "summary": "A natural language processing engine mining patient forum discussions and clinical trial logs to detect unreported adverse drug interactions.",
    "description": "A natural language processing engine mining patient forum discussions and clinical trial logs to detect unreported adverse drug interactions.\n\nProblem Context & Motivation:\nClinical trials involve limited cohorts; rare and dangerous drug-drug interactions only appear after mass public distribution.\n\nObjectives:\n- Extract drug entities, dosages, and adverse symptom mentions from social health forums.\n- Correlate reported side effects against known manufacturer package inserts.\n- Surface statistically significant emerging adverse event signals weeks ahead of official recalls.\n\nFunctional Requirements:\n- Text ingestion pipeline scanning unstructured patient reviews and clinical notes.\n- Drug-symptom co-occurrence matrix visualizer.\n- Risk alerting threshold engine flagging potential adverse interaction clusters.\n\nConstraints:\nIdentifies off-label interactions with high statistical confidence (disproportionality scores).\n\nExpected Deliverables:\nPharmacovigilance analytics dashboard displaying emerging drug interaction signals and patient sentiment trends.",
    "domain": "Healthcare and MedTech",
    "category": "Healthcare and MedTech",
    "difficulty": "medium",
    "requiredSkills": [
      "BioNLP",
      "Entity Recognition",
      "Sentiment Analysis",
      "Python",
      "React"
    ],
    "tags": [
      "Pharma",
      "NLP",
      "Pharmacovigilance",
      "Public Health"
    ],
    "targetAudience": "Pharmaceutical safety officers and public health regulatory agencies (FDA, EMA)",
    "motivation": "Clinical trials involve limited cohorts; rare and dangerous drug-drug interactions only appear after mass public distribution.",
    "objectives": [
      "Extract drug entities, dosages, and adverse symptom mentions from social health forums.",
      "Correlate reported side effects against known manufacturer package inserts.",
      "Surface statistically significant emerging adverse event signals weeks ahead of official recalls."
    ],
    "functionalRequirements": [
      "Text ingestion pipeline scanning unstructured patient reviews and clinical notes.",
      "Drug-symptom co-occurrence matrix visualizer.",
      "Risk alerting threshold engine flagging potential adverse interaction clusters."
    ],
    "constraints": "Identifies off-label interactions with high statistical confidence (disproportionality scores).",
    "expectedOutcome": "Pharmacovigilance analytics dashboard displaying emerging drug interaction signals and patient sentiment trends.",
    "acceptanceCriteria": [
      "Detects documented adverse interactions in sample patient forum corpora with > 85% recall."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Biomedical Entity Extraction",
        "weight": 40,
        "description": "Accurate extraction of drug names and colloquial symptom descriptions."
      },
      {
        "criterion": "Statistical Signal Detection",
        "weight": 35,
        "description": "Calculation of Reporting Odds Ratio (ROR) and disproportionality."
      },
      {
        "criterion": "Regulatory Reporting UI",
        "weight": 25,
        "description": "Actionable summary reports for drug safety boards."
      }
    ],
    "recommendedTechnologies": [
      "Python",
      "HuggingFace BioLinkBERT",
      "FastAPI",
      "React",
      "Plotly"
    ],
    "estimatedScope": "36 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_health_04",
    "code": "HEALTH-04",
    "title": "Digital Cognitive Assessment Tool for Early Mild Cognitive Impairment",
    "summary": "A gamified tablet/web test evaluating fine-motor drawing kinematics, voice pause acoustics, and short-term memory recall for early dementia screening.",
    "description": "A gamified tablet/web test evaluating fine-motor drawing kinematics, voice pause acoustics, and short-term memory recall for early dementia screening.\n\nProblem Context & Motivation:\nTraditional pen-and-paper memory tests fail to detect subtle microscopic motor and vocal hesitations that precede Alzheimer's onset.\n\nObjectives:\n- Measure pen-stroke acceleration, pressure, and hesitation time during digital clock-drawing tasks.\n- Analyze acoustic pause-to-speech ratio during story recall tasks.\n- Generate a multi-factor cognitive stability index calibrated against age norms.\n\nFunctional Requirements:\n- Interactive digital canvas for standardized drawing tests (Clock Drawing Test, Trail Making).\n- Voice recording assessment analyzing vocal fluency and hesitation pauses.\n- Clinical summary report comparing patient score against age-matched baseline cohorts.\n\nConstraints:\nZero frustration for elderly users; accessible touch and high-contrast controls.\n\nExpected Deliverables:\nInteractive patient assessment application with clinician evaluation report and kinematic visualizer.",
    "domain": "Healthcare and MedTech",
    "category": "Healthcare and MedTech",
    "difficulty": "hard",
    "requiredSkills": [
      "Audio Processing",
      "Kinematic Analysis",
      "Web Audio API",
      "Canvas",
      "React"
    ],
    "tags": [
      "Neurology",
      "Digital Biomarkers",
      "Cognitive Health",
      "Elder Care"
    ],
    "targetAudience": "Geriatricians, primary care doctors, and clinical memory clinics",
    "motivation": "Traditional pen-and-paper memory tests fail to detect subtle microscopic motor and vocal hesitations that precede Alzheimer's onset.",
    "objectives": [
      "Measure pen-stroke acceleration, pressure, and hesitation time during digital clock-drawing tasks.",
      "Analyze acoustic pause-to-speech ratio during story recall tasks.",
      "Generate a multi-factor cognitive stability index calibrated against age norms."
    ],
    "functionalRequirements": [
      "Interactive digital canvas for standardized drawing tests (Clock Drawing Test, Trail Making).",
      "Voice recording assessment analyzing vocal fluency and hesitation pauses.",
      "Clinical summary report comparing patient score against age-matched baseline cohorts."
    ],
    "constraints": "Zero frustration for elderly users; accessible touch and high-contrast controls.",
    "expectedOutcome": "Interactive patient assessment application with clinician evaluation report and kinematic visualizer.",
    "acceptanceCriteria": [
      "Accurately records micro-hesitations during drawing and calculates pause-to-speech ratios."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Digital Biomarker Kinematics",
        "weight": 40,
        "description": "Precision in capturing micro-hesitations and stroke velocity."
      },
      {
        "criterion": "Elderly Accessibility UX",
        "weight": 35,
        "description": "Gentle, non-intimidating, high-contrast user interface."
      },
      {
        "criterion": "Clinical Diagnostic Clarity",
        "weight": 25,
        "description": "Scientifically grounded scoring breakdown for physicians."
      }
    ],
    "recommendedTechnologies": [
      "React",
      "HTML5 Canvas",
      "Web Audio API",
      "FastAPI",
      "Tailwind CSS"
    ],
    "estimatedScope": "48 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_health_05",
    "code": "HEALTH-05",
    "title": "Emergency Room Triage Protocol Optimizer & Bed Capacity Forecaster",
    "summary": "A predictive hospital operations system that models ER patient arrivals, acuity scores (ESI 1-5), and hospital bed bottlenecks.",
    "description": "A predictive hospital operations system that models ER patient arrivals, acuity scores (ESI 1-5), and hospital bed bottlenecks.\n\nProblem Context & Motivation:\nEmergency department overcrowding causes severe ambulance diversion and increased mortality rates during seasonal surges.\n\nObjectives:\n- Classify arriving patient acuity using the Emergency Severity Index (ESI).\n- Simulate ER patient flow from intake to lab testing, imaging, and inpatient admission.\n- Forecast bed shortages 6 to 12 hours in advance to prompt early discharges.\n\nFunctional Requirements:\n- Live ER status board showing occupied beds, waiting room wait times, and acuity counts.\n- Bed occupancy forecaster graphing projected demand against available staffed beds.\n- Simulated 'Surge Scenario' button demonstrating protocol shifts during mass casualty incidents.\n\nConstraints:\nModel accounts for staffing constraints and bed cleaning turnaround times.\n\nExpected Deliverables:\nInteractive hospital command center dashboard displaying real-time patient queue and predictive bed capacity.",
    "domain": "Healthcare and MedTech",
    "category": "Healthcare and MedTech",
    "difficulty": "medium",
    "requiredSkills": [
      "Discrete Event Simulation",
      "Predictive Modeling",
      "React",
      "Python",
      "Tailwind CSS"
    ],
    "tags": [
      "Hospital Ops",
      "Emergency Medicine",
      "Simulation",
      "Healthcare"
    ],
    "targetAudience": "Emergency department medical directors and hospital bed coordinators",
    "motivation": "Emergency department overcrowding causes severe ambulance diversion and increased mortality rates during seasonal surges.",
    "objectives": [
      "Classify arriving patient acuity using the Emergency Severity Index (ESI).",
      "Simulate ER patient flow from intake to lab testing, imaging, and inpatient admission.",
      "Forecast bed shortages 6 to 12 hours in advance to prompt early discharges."
    ],
    "functionalRequirements": [
      "Live ER status board showing occupied beds, waiting room wait times, and acuity counts.",
      "Bed occupancy forecaster graphing projected demand against available staffed beds.",
      "Simulated 'Surge Scenario' button demonstrating protocol shifts during mass casualty incidents."
    ],
    "constraints": "Model accounts for staffing constraints and bed cleaning turnaround times.",
    "expectedOutcome": "Interactive hospital command center dashboard displaying real-time patient queue and predictive bed capacity.",
    "acceptanceCriteria": [
      "Accurately predicts simulated bed bottleneck and alerts coordinators 4 hours in advance."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Patient Flow Simulation Realism",
        "weight": 40,
        "description": "Accuracy of wait time modeling and acuity transitions."
      },
      {
        "criterion": "Predictive Capacity Forecasting",
        "weight": 35,
        "description": "Early detection of capacity shortfalls."
      },
      {
        "criterion": "Command Center Dashboard UX",
        "weight": 25,
        "description": "Actionable status overview for busy ER charge nurses."
      }
    ],
    "recommendedTechnologies": [
      "Python",
      "SimPy / Custom Simulation",
      "FastAPI",
      "React",
      "Recharts"
    ],
    "estimatedScope": "36 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_health_06",
    "code": "HEALTH-06",
    "title": "Chronic Disease Self-Management App with Continuous Glucose Monitor Sync",
    "summary": "A patient companion mobile web app that correlates continuous glucose monitor (CGM) readings with meal photos, activity, and insulin doses.",
    "description": "A patient companion mobile web app that correlates continuous glucose monitor (CGM) readings with meal photos, activity, and insulin doses.\n\nProblem Context & Motivation:\nPatients struggle to understand why their blood sugar spikes, lacking easy ways to connect specific meals to delayed glucose reactions.\n\nObjectives:\n- Ingest and graph continuous interstitial glucose telemetry (5-minute intervals).\n- Log meals via quick smartphone photo with automated carbohydrate estimation.\n- Calculate Time-in-Range (TIR) metrics and identify recurring overnight hypoglycemia patterns.\n\nFunctional Requirements:\n- Dynamic glucose chart showing target range (70-180 mg/dL) with interactive meal event pins.\n- One-touch meal, exercise, and insulin dose logging.\n- Endocrinologist exportable AGP (Ambulatory Glucose Profile) PDF report.\n\nConstraints:\nStrict local encryption of patient biometric data; emergency low glucose alerts.\n\nExpected Deliverables:\nMobile web PWA synchronizing simulated CGM telemetry with meal photos and generating clinical AGP reports.",
    "domain": "Healthcare and MedTech",
    "category": "Healthcare and MedTech",
    "difficulty": "medium",
    "requiredSkills": [
      "Health Data Sync",
      "Time Series",
      "Computer Vision",
      "PWA",
      "React"
    ],
    "tags": [
      "Diabetes",
      "Digital Health",
      "CGM",
      "Mobile Health"
    ],
    "targetAudience": "Type 1 and Type 2 diabetic patients and their endocrinologists",
    "motivation": "Patients struggle to understand why their blood sugar spikes, lacking easy ways to connect specific meals to delayed glucose reactions.",
    "objectives": [
      "Ingest and graph continuous interstitial glucose telemetry (5-minute intervals).",
      "Log meals via quick smartphone photo with automated carbohydrate estimation.",
      "Calculate Time-in-Range (TIR) metrics and identify recurring overnight hypoglycemia patterns."
    ],
    "functionalRequirements": [
      "Dynamic glucose chart showing target range (70-180 mg/dL) with interactive meal event pins.",
      "One-touch meal, exercise, and insulin dose logging.",
      "Endocrinologist exportable AGP (Ambulatory Glucose Profile) PDF report."
    ],
    "constraints": "Strict local encryption of patient biometric data; emergency low glucose alerts.",
    "expectedOutcome": "Mobile web PWA synchronizing simulated CGM telemetry with meal photos and generating clinical AGP reports.",
    "acceptanceCriteria": [
      "Correctly calculates Time-in-Range percentage and correlates glucose spikes with meal events."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Glucose Visualization & Analytics",
        "weight": 40,
        "description": "Adherence to clinical AGP visualization standards."
      },
      {
        "criterion": "Patient Logging Friction",
        "weight": 35,
        "description": "Speed and simplicity of logging meals and insulin."
      },
      {
        "criterion": "Clinical Export Quality",
        "weight": 25,
        "description": "Professional PDF summary for physician review."
      }
    ],
    "recommendedTechnologies": [
      "React",
      "TypeScript",
      "Recharts",
      "IndexedDB",
      "Tailwind CSS"
    ],
    "estimatedScope": "36 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_health_07",
    "code": "HEALTH-07",
    "title": "Sterile Surgical Instrument Counting & Vision Verification Kit",
    "summary": "An operating room camera assistance tool that verifies all surgical sponges, needles, and forceps are accounted for before incision closure.",
    "description": "An operating room camera assistance tool that verifies all surgical sponges, needles, and forceps are accounted for before incision closure.\n\nProblem Context & Motivation:\nRetained surgical instruments occur in 1 out of every 5,500 operations, causing fatal sepsis and multimillion-dollar malpractice suits.\n\nObjectives:\n- Detect and count diverse surgical tools (sponges, clamps, scalpels, needles) on a sterile tray.\n- Track instruments added to and removed from the active operative field.\n- Enforce zero-discrepancy checklist before allowing surgical team to proceed to closing.\n\nFunctional Requirements:\n- Live camera tray scanner detecting and segmenting surgical tools.\n- Discrepancy counter comparing preoperative baseline inventory against closing count.\n- Audible green confirmation tone when 100% count reconciles.\n\nConstraints:\nZero false negatives on small surgical needles and radiopaque sponges.\n\nExpected Deliverables:\nOperating room assistance application that tracks tool counts via camera and alerts if an item is missing.",
    "domain": "Healthcare and MedTech",
    "category": "Healthcare and MedTech",
    "difficulty": "hard",
    "requiredSkills": [
      "Object Detection",
      "YOLO / Roboflow",
      "Computer Vision",
      "React",
      "FastAPI"
    ],
    "tags": [
      "Surgery",
      "Patient Safety",
      "Computer Vision",
      "MedTech"
    ],
    "targetAudience": "Operating room circulating nurses and surgical teams",
    "motivation": "Retained surgical instruments occur in 1 out of every 5,500 operations, causing fatal sepsis and multimillion-dollar malpractice suits.",
    "objectives": [
      "Detect and count diverse surgical tools (sponges, clamps, scalpels, needles) on a sterile tray.",
      "Track instruments added to and removed from the active operative field.",
      "Enforce zero-discrepancy checklist before allowing surgical team to proceed to closing."
    ],
    "functionalRequirements": [
      "Live camera tray scanner detecting and segmenting surgical tools.",
      "Discrepancy counter comparing preoperative baseline inventory against closing count.",
      "Audible green confirmation tone when 100% count reconciles."
    ],
    "constraints": "Zero false negatives on small surgical needles and radiopaque sponges.",
    "expectedOutcome": "Operating room assistance application that tracks tool counts via camera and alerts if an item is missing.",
    "acceptanceCriteria": [
      "Successfully flags missing instrument when 1 of 10 tools is removed from test tray."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Detection Accuracy",
        "weight": 45,
        "description": "Reliable identification of overlapping and reflective metallic instruments."
      },
      {
        "criterion": "Checklist Safety Safeguards",
        "weight": 35,
        "description": "Strict reconciliation protocol preventing premature closure."
      },
      {
        "criterion": "Hands-Free Sterile UI",
        "weight": 20,
        "description": "High-visibility status readable across an operating theater."
      }
    ],
    "recommendedTechnologies": [
      "Python",
      "FastAPI",
      "OpenCV / YOLO",
      "React",
      "WebSockets"
    ],
    "estimatedScope": "48 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_health_08",
    "code": "HEALTH-08",
    "title": "Mental Health Crisis Support Bot with Clinician Escalation Handoff",
    "summary": "An empathetic conversational support bot offering evidence-based CBT exercises while monitoring suicide risk and executing clinical handoff.",
    "description": "An empathetic conversational support bot offering evidence-based CBT exercises while monitoring suicide risk and executing clinical handoff.\n\nProblem Context & Motivation:\nHelplines experience massive wait times during late night hours when individuals are at their most vulnerable.\n\nObjectives:\n- Provide grounded Cognitive Behavioral Therapy (CBT) reflection prompts.\n- Perform real-time semantic risk screening for self-harm and acute crisis cues.\n- Seamlessly transfer user and sanitized conversation context to a live human counselor.\n\nFunctional Requirements:\n- Gentle, calming chat interface with immediate SOS exit button.\n- Automated Colombia-Suicide Severity Rating Scale (C-SSRS) risk trigger detection.\n- Counselor supervisor dashboard receiving escalated crisis calls with live transcript.\n\nConstraints:\nNever invalidates user feelings; immediate escalation within 5 seconds of self-harm intent.\n\nExpected Deliverables:\nCrisis chat application with active risk monitoring and smooth handoff to simulated counselor console.",
    "domain": "Healthcare and MedTech",
    "category": "Healthcare and MedTech",
    "difficulty": "medium",
    "requiredSkills": [
      "Conversational AI",
      "Clinical Triage",
      "WebSockets",
      "React",
      "Node.js"
    ],
    "tags": [
      "Mental Health",
      "NLP",
      "Crisis Intervention",
      "Healthcare"
    ],
    "targetAudience": "University counseling centers and crisis helpline organizations",
    "motivation": "Helplines experience massive wait times during late night hours when individuals are at their most vulnerable.",
    "objectives": [
      "Provide grounded Cognitive Behavioral Therapy (CBT) reflection prompts.",
      "Perform real-time semantic risk screening for self-harm and acute crisis cues.",
      "Seamlessly transfer user and sanitized conversation context to a live human counselor."
    ],
    "functionalRequirements": [
      "Gentle, calming chat interface with immediate SOS exit button.",
      "Automated Colombia-Suicide Severity Rating Scale (C-SSRS) risk trigger detection.",
      "Counselor supervisor dashboard receiving escalated crisis calls with live transcript."
    ],
    "constraints": "Never invalidates user feelings; immediate escalation within 5 seconds of self-harm intent.",
    "expectedOutcome": "Crisis chat application with active risk monitoring and smooth handoff to simulated counselor console.",
    "acceptanceCriteria": [
      "Correctly detects implicit self-harm phrases and triggers immediate human counselor escalation."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Crisis Detection Sensitivity",
        "weight": 45,
        "description": "Catching covert suicidal ideation without false comfort promises."
      },
      {
        "criterion": "Counselor Handoff Protocol",
        "weight": 35,
        "description": "Smooth transition of context to human responder."
      },
      {
        "criterion": "Empathetic Tone & Boundaries",
        "weight": 20,
        "description": "Adherence to clinically validated peer-support boundaries."
      }
    ],
    "recommendedTechnologies": [
      "Node.js",
      "Express",
      "Socket.io",
      "React",
      "Tailwind CSS"
    ],
    "estimatedScope": "36 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_health_09",
    "code": "HEALTH-09",
    "title": "Post-Operative Rehabilitation Tracking with Computer Vision Pose Estimation",
    "summary": "A webcam physical therapy tracker analyzing joint range-of-motion (ROM) and exercise rep counts for knee and shoulder replacement patients.",
    "description": "A webcam physical therapy tracker analyzing joint range-of-motion (ROM) and exercise rep counts for knee and shoulder replacement patients.\n\nProblem Context & Motivation:\nPatients performing home rehabilitation exercises without guidance often adopt compensatory movements that delay joint healing.\n\nObjectives:\n- Track 3D skeletal joints (hip, knee, ankle, shoulder) via standard laptop webcam.\n- Calculate joint angles in real time and evaluate range-of-motion against surgical goals.\n- Provide instant spoken audio feedback ('Keep your knee aligned', 'Good depth').\n\nFunctional Requirements:\n- Webcam workout interface with skeletal pose overlay and real-time degree meter.\n- Repetition counter logging valid reps and rejecting incorrect compensatory form.\n- Physical therapist progress dashboard tracking ROM improvement over weeks.\n\nConstraints:\nOperates in browser at 30 FPS; accommodates patients seated or using walkers.\n\nExpected Deliverables:\nWeb rehabilitation app that guides patients through knee/shoulder exercises with real-time audio-visual correction.",
    "domain": "Healthcare and MedTech",
    "category": "Healthcare and MedTech",
    "difficulty": "hard",
    "requiredSkills": [
      "MediaPipe Pose",
      "Kinematics",
      "Computer Vision",
      "React",
      "Chart.js"
    ],
    "tags": [
      "Physical Therapy",
      "Computer Vision",
      "Rehabilitation",
      "MedTech"
    ],
    "targetAudience": "Orthopedic physical therapists and post-surgical recovery patients",
    "motivation": "Patients performing home rehabilitation exercises without guidance often adopt compensatory movements that delay joint healing.",
    "objectives": [
      "Track 3D skeletal joints (hip, knee, ankle, shoulder) via standard laptop webcam.",
      "Calculate joint angles in real time and evaluate range-of-motion against surgical goals.",
      "Provide instant spoken audio feedback ('Keep your knee aligned', 'Good depth')."
    ],
    "functionalRequirements": [
      "Webcam workout interface with skeletal pose overlay and real-time degree meter.",
      "Repetition counter logging valid reps and rejecting incorrect compensatory form.",
      "Physical therapist progress dashboard tracking ROM improvement over weeks."
    ],
    "constraints": "Operates in browser at 30 FPS; accommodates patients seated or using walkers.",
    "expectedOutcome": "Web rehabilitation app that guides patients through knee/shoulder exercises with real-time audio-visual correction.",
    "acceptanceCriteria": [
      "Accurately measures knee flexion angle and counts valid reps within 3 degrees of manual goniometer."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Angle Calculation Precision",
        "weight": 45,
        "description": "Goniometric accuracy of joint angle measurement."
      },
      {
        "criterion": "Real-Time Biofeedback",
        "weight": 35,
        "description": "Helpful audio/visual form cues that prevent injury."
      },
      {
        "criterion": "Therapist Progress Dashboard",
        "weight": 20,
        "description": "Clear longitudinal recovery charts for clinicians."
      }
    ],
    "recommendedTechnologies": [
      "MediaPipe Pose",
      "React",
      "TypeScript",
      "Canvas API",
      "Tailwind CSS"
    ],
    "estimatedScope": "48 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_health_10",
    "code": "HEALTH-10",
    "title": "Decentralized Clinical Trial Consent & Audit Trail Platform",
    "summary": "A tamper-evident patient informed consent platform ensuring version-controlled protocol changes are cryptographically signed by trial participants.",
    "description": "A tamper-evident patient informed consent platform ensuring version-controlled protocol changes are cryptographically signed by trial participants.\n\nProblem Context & Motivation:\nAudits frequently discover clinical trial sites using outdated paper consent forms or missing proper re-consent for amended protocols.\n\nObjectives:\n- Deliver interactive multimedia consent modules with comprehension quiz checks.\n- Capture verifiable cryptographic signatures on immutable protocol snapshots.\n- Notify patients and mandate re-consent whenever a trial protocol amendment is filed.\n\nFunctional Requirements:\n- Patient mobile-friendly consent walkthrough with embedded explanatory videos.\n- Mandatory comprehension verification check before signature enabling.\n- Auditor portal verifying SHA-256 hash proofs of signed consent documents.\n\nConstraints:\nCompliant with FDA 21 CFR Part 11 requirements for electronic signatures.\n\nExpected Deliverables:\nInformed consent web platform with interactive comprehension checks, digital signatures, and auditor verification.",
    "domain": "Healthcare and MedTech",
    "category": "Healthcare and MedTech",
    "difficulty": "medium",
    "requiredSkills": [
      "Digital Signatures",
      "WebCrypto API",
      "Audit Logging",
      "React",
      "Node.js"
    ],
    "tags": [
      "Clinical Trials",
      "Compliance",
      "Informed Consent",
      "Bioethics"
    ],
    "targetAudience": "Clinical research coordinators (CROs) and clinical trial participants",
    "motivation": "Audits frequently discover clinical trial sites using outdated paper consent forms or missing proper re-consent for amended protocols.",
    "objectives": [
      "Deliver interactive multimedia consent modules with comprehension quiz checks.",
      "Capture verifiable cryptographic signatures on immutable protocol snapshots.",
      "Notify patients and mandate re-consent whenever a trial protocol amendment is filed."
    ],
    "functionalRequirements": [
      "Patient mobile-friendly consent walkthrough with embedded explanatory videos.",
      "Mandatory comprehension verification check before signature enabling.",
      "Auditor portal verifying SHA-256 hash proofs of signed consent documents."
    ],
    "constraints": "Compliant with FDA 21 CFR Part 11 requirements for electronic signatures.",
    "expectedOutcome": "Informed consent web platform with interactive comprehension checks, digital signatures, and auditor verification.",
    "acceptanceCriteria": [
      "Generates tamper-evident cryptographic signature bundle and rejects modified consent records."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Regulatory & Cryptographic Rigor",
        "weight": 45,
        "description": "Compliance with 21 CFR Part 11 and tamper-proof audit trails."
      },
      {
        "criterion": "Patient Comprehension Design",
        "weight": 35,
        "description": "Plain-language explanations and comprehension quizzes."
      },
      {
        "criterion": "Protocol Amendment Workflow",
        "weight": 20,
        "description": "Managing version updates and required re-consents."
      }
    ],
    "recommendedTechnologies": [
      "React",
      "Node.js",
      "WebCrypto API",
      "PDF-Lib",
      "Tailwind CSS"
    ],
    "estimatedScope": "36 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_fin_01",
    "code": "FIN-01",
    "title": "Real-Time Cross-Border Remittance Settlement with Currency Arbitrage",
    "summary": "A multi-currency payment routing engine that calculates optimal liquidity paths across banking rails and local payment gateways to minimize fees.",
    "description": "A multi-currency payment routing engine that calculates optimal liquidity paths across banking rails and local payment gateways to minimize fees.\n\nProblem Context & Motivation:\nMigrant workers lose up to 7% of their hard-earned remittances in hidden exchange rate markups and intermediary wire fees.\n\nObjectives:\n- Construct a real-time graph of multi-currency foreign exchange pairs and transfer rails.\n- Calculate minimum-fee and fastest-settlement transfer routes using Dijkstra's algorithm.\n- Lock guaranteed exchange rates with automatic slippage protection.\n\nFunctional Requirements:\n- Transfer quote calculator comparing fees against traditional banking rails.\n- Live multi-hop routing visualizer showing currency conversion hops.\n- Recipient delivery tracker indicating processing milestones.\n\nConstraints:\nSimulated fee total under 1.5% of transfer value; calculation time < 100ms.\n\nExpected Deliverables:\nInteractive remittance portal showing real-time multi-hop fee optimization and delivery tracking.",
    "domain": "FinTech",
    "category": "FinTech",
    "difficulty": "hard",
    "requiredSkills": [
      "Graph Algorithms",
      "Currency Exchange",
      "Financial Engineering",
      "Node.js",
      "React"
    ],
    "tags": [
      "FinTech",
      "Payments",
      "Remittance",
      "Currency Arbitrage"
    ],
    "targetAudience": "Cross-border migrant workers and international freelance contractors",
    "motivation": "Migrant workers lose up to 7% of their hard-earned remittances in hidden exchange rate markups and intermediary wire fees.",
    "objectives": [
      "Construct a real-time graph of multi-currency foreign exchange pairs and transfer rails.",
      "Calculate minimum-fee and fastest-settlement transfer routes using Dijkstra's algorithm.",
      "Lock guaranteed exchange rates with automatic slippage protection."
    ],
    "functionalRequirements": [
      "Transfer quote calculator comparing fees against traditional banking rails.",
      "Live multi-hop routing visualizer showing currency conversion hops.",
      "Recipient delivery tracker indicating processing milestones."
    ],
    "constraints": "Simulated fee total under 1.5% of transfer value; calculation time < 100ms.",
    "expectedOutcome": "Interactive remittance portal showing real-time multi-hop fee optimization and delivery tracking.",
    "acceptanceCriteria": [
      "Demonstrates multi-hop currency route that saves > 40% in fees compared to direct single-hop transfer."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Routing Optimization Algorithm",
        "weight": 45,
        "description": "Graph pathfinding accuracy incorporating fees, spread, and speed."
      },
      {
        "criterion": "Fee Transparency & Breakdown",
        "weight": 35,
        "description": "Zero hidden markup and clear cost comparisons."
      },
      {
        "criterion": "Payment Tracking UX",
        "weight": 20,
        "description": "Reassuring transfer milestone updates for senders."
      }
    ],
    "recommendedTechnologies": [
      "Node.js / Express",
      "React",
      "TypeScript",
      "Tailwind CSS",
      "Recharts"
    ],
    "estimatedScope": "36 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_fin_02",
    "code": "FIN-02",
    "title": "Open Banking Micro-Savings & Automated Micro-Investing Platform",
    "summary": "A behavioral finance app utilizing Open Banking API feeds to round up spare change and automatically invest in diversified fractional baskets.",
    "description": "A behavioral finance app utilizing Open Banking API feeds to round up spare change and automatically invest in diversified fractional baskets.\n\nProblem Context & Motivation:\nYoung earners struggle to save lump sums, failing to build emergency funds and compound wealth early in their careers.\n\nObjectives:\n- Ingest banking transaction feeds and calculate transaction spare change round-ups.\n- Apply smart behavioral saving triggers (e.g. 52-week challenge, rain-day savings).\n- Allocate accumulated micro-savings into fractional diversified ETF portfolios.\n\nFunctional Requirements:\n- Bank account linking simulation with realistic transaction feed generator.\n- Configurable round-up rules (round to nearest $1, $5, or 2x multiplier).\n- Portfolio growth forecaster demonstrating compound interest over 10-30 years.\n\nConstraints:\nSimulated execution; accurate fractional cent accounting down to 4 decimal places.\n\nExpected Deliverables:\nPersonal finance web app tracking round-ups from mock card swipes and modeling investment growth.",
    "domain": "FinTech",
    "category": "FinTech",
    "difficulty": "medium",
    "requiredSkills": [
      "Open Banking APIs",
      "Behavioral Economics",
      "Financial Planning",
      "React",
      "Node.js"
    ],
    "tags": [
      "FinTech",
      "Micro-Investing",
      "Open Banking",
      "WealthTech"
    ],
    "targetAudience": "Gen-Z and young professionals beginning their personal investment journey",
    "motivation": "Young earners struggle to save lump sums, failing to build emergency funds and compound wealth early in their careers.",
    "objectives": [
      "Ingest banking transaction feeds and calculate transaction spare change round-ups.",
      "Apply smart behavioral saving triggers (e.g. 52-week challenge, rain-day savings).",
      "Allocate accumulated micro-savings into fractional diversified ETF portfolios."
    ],
    "functionalRequirements": [
      "Bank account linking simulation with realistic transaction feed generator.",
      "Configurable round-up rules (round to nearest $1, $5, or 2x multiplier).",
      "Portfolio growth forecaster demonstrating compound interest over 10-30 years."
    ],
    "constraints": "Simulated execution; accurate fractional cent accounting down to 4 decimal places.",
    "expectedOutcome": "Personal finance web app tracking round-ups from mock card swipes and modeling investment growth.",
    "acceptanceCriteria": [
      "Accurately calculates round-ups across transaction categories and projects portfolio balance."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Behavioral Saving Automation",
        "weight": 40,
        "description": "Variety and cleverness of automated saving rules."
      },
      {
        "criterion": "Compound Growth Visualization",
        "weight": 35,
        "description": "Engaging charts showing the long-term impact of spare change."
      },
      {
        "criterion": "Mobile Banking Aesthetics",
        "weight": 25,
        "description": "Modern, gamified, encouraging personal finance interface."
      }
    ],
    "recommendedTechnologies": [
      "React",
      "Node.js",
      "Recharts",
      "Tailwind CSS",
      "Zustand"
    ],
    "estimatedScope": "36 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_fin_03",
    "code": "FIN-03",
    "title": "Synthetic Identity Fraud Detection Engine for Digital Onboarding",
    "summary": "An identity verification defense system detecting fabricated identities created by combining real stolen SSNs with fictitious names.",
    "description": "An identity verification defense system detecting fabricated identities created by combining real stolen SSNs with fictitious names.\n\nProblem Context & Motivation:\nSynthetic identity fraud is the fastest-growing financial crime, costing lenders billions in 'bust-out' credit losses.\n\nObjectives:\n- Analyze applicant graph networks for shared physical addresses, phone clusters, and SSN issue dates.\n- Identify anomalous credit bureau dormancy patterns followed by rapid credit line expansion.\n- Produce an instant fraud risk score with visual entity relationship graphs.\n\nFunctional Requirements:\n- Customer onboarding simulation form with instant risk decisioning.\n- Entity resolution graph showing shared links between supposedly unrelated applicants.\n- Fraud analyst investigation panel with evidence Dossier export.\n\nConstraints:\nLow false positive rate (< 0.5%) to avoid turning away genuine thin-file credit applicants.\n\nExpected Deliverables:\nAnti-fraud console displaying applicant risk scores, linked identity clusters, and fraud factor breakdowns.",
    "domain": "FinTech",
    "category": "FinTech",
    "difficulty": "hard",
    "requiredSkills": [
      "Graph Analytics",
      "Machine Learning",
      "Identity Verification",
      "Python",
      "FastAPI"
    ],
    "tags": [
      "Fraud Prevention",
      "Identity",
      "AML",
      "Cybersecurity"
    ],
    "targetAudience": "Digital banks, credit card issuers, and fintech onboarding teams",
    "motivation": "Synthetic identity fraud is the fastest-growing financial crime, costing lenders billions in 'bust-out' credit losses.",
    "objectives": [
      "Analyze applicant graph networks for shared physical addresses, phone clusters, and SSN issue dates.",
      "Identify anomalous credit bureau dormancy patterns followed by rapid credit line expansion.",
      "Produce an instant fraud risk score with visual entity relationship graphs."
    ],
    "functionalRequirements": [
      "Customer onboarding simulation form with instant risk decisioning.",
      "Entity resolution graph showing shared links between supposedly unrelated applicants.",
      "Fraud analyst investigation panel with evidence Dossier export."
    ],
    "constraints": "Low false positive rate (< 0.5%) to avoid turning away genuine thin-file credit applicants.",
    "expectedOutcome": "Anti-fraud console displaying applicant risk scores, linked identity clusters, and fraud factor breakdowns.",
    "acceptanceCriteria": [
      "Correctly flags synthetic identity test cases sharing burner phone clusters and SSN anomalies."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Synthetic Pattern Detection",
        "weight": 45,
        "description": "Detection of spliced identities and address recycling."
      },
      {
        "criterion": "Graph Entity Resolution",
        "weight": 35,
        "description": "Visualizing hidden links between fraudulent applicant accounts."
      },
      {
        "criterion": "Analyst Investigation Tooling",
        "weight": 20,
        "description": "Evidence audit trail supporting fraud report filing."
      }
    ],
    "recommendedTechnologies": [
      "Python",
      "NetworkX / Neo4j",
      "FastAPI",
      "React",
      "D3.js"
    ],
    "estimatedScope": "48 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_fin_04",
    "code": "FIN-04",
    "title": "SME Dynamic Cash Flow Forecasting & Invoice Factoring Platform",
    "summary": "A predictive working capital management tool for small businesses that forecasts payroll shortfalls and offers instant invoice advance financing.",
    "description": "A predictive working capital management tool for small businesses that forecasts payroll shortfalls and offers instant invoice advance financing.\n\nProblem Context & Motivation:\nOver 80% of small business failures stem from cash flow insolvency caused by enterprise clients delaying invoice payments by 60-90 days.\n\nObjectives:\n- Sync accounts receivable (A/R) and accounts payable (A/P) to project 90-day cash balances.\n- Identify upcoming payroll shortfalls 3 weeks in advance.\n- Calculate fair discount factoring rates allowing SMEs to unlock 85% cash on unpaid invoices immediately.\n\nFunctional Requirements:\n- Cash flow runway chart with projected dip warnings.\n- Invoice factoring marketplace where users click 'Advance Cash' on pending invoices.\n- Automated reconciliation when the end client finally pays the invoice.\n\nConstraints:\nAccurate daily cash projections accounting for recurring payroll, rent, and vendor terms.\n\nExpected Deliverables:\nSmall business financial dashboard showing projected runway and instant invoice factoring marketplace.",
    "domain": "FinTech",
    "category": "FinTech",
    "difficulty": "medium",
    "requiredSkills": [
      "Time Series",
      "Accounting APIs",
      "Credit Risk",
      "React",
      "Python"
    ],
    "tags": [
      "SME Banking",
      "Invoicing",
      "Cash Flow",
      "Factoring"
    ],
    "targetAudience": "Small business owners, freelance agencies, and B2B suppliers",
    "motivation": "Over 80% of small business failures stem from cash flow insolvency caused by enterprise clients delaying invoice payments by 60-90 days.",
    "objectives": [
      "Sync accounts receivable (A/R) and accounts payable (A/P) to project 90-day cash balances.",
      "Identify upcoming payroll shortfalls 3 weeks in advance.",
      "Calculate fair discount factoring rates allowing SMEs to unlock 85% cash on unpaid invoices immediately."
    ],
    "functionalRequirements": [
      "Cash flow runway chart with projected dip warnings.",
      "Invoice factoring marketplace where users click 'Advance Cash' on pending invoices.",
      "Automated reconciliation when the end client finally pays the invoice."
    ],
    "constraints": "Accurate daily cash projections accounting for recurring payroll, rent, and vendor terms.",
    "expectedOutcome": "Small business financial dashboard showing projected runway and instant invoice factoring marketplace.",
    "acceptanceCriteria": [
      "Detects simulated payroll cash shortfall and calculates correct invoice advance factoring terms."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Cash Flow Forecasting Accuracy",
        "weight": 40,
        "description": "Dynamic modeling of variable debtor payment cycles."
      },
      {
        "criterion": "Factoring Underwriting Logic",
        "weight": 35,
        "description": "Transparent fee discounting based on debtor credit risk."
      },
      {
        "criterion": "SME Owner Experience",
        "weight": 25,
        "description": "Stress-relieving, clear financial runway visualization."
      }
    ],
    "recommendedTechnologies": [
      "React",
      "FastAPI",
      "Recharts",
      "Tailwind CSS",
      "PostgreSQL / SQLite"
    ],
    "estimatedScope": "36 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_fin_05",
    "code": "FIN-05",
    "title": "Carbon Footprint Tracking Tied to Real-Time Payment Transaction Feeds",
    "summary": "A banking companion that converts credit card merchant category codes (MCC) and itemized receipts into personal CO2 emission footprints.",
    "description": "A banking companion that converts credit card merchant category codes (MCC) and itemized receipts into personal CO2 emission footprints.\n\nProblem Context & Motivation:\nConsumers want to reduce their environmental impact but have no visibility into how their daily spending drives emissions.\n\nObjectives:\n- Map merchant category codes and line-item purchases to standard carbon emission factors (exiobase / GHG protocol).\n- Display monthly carbon budget progress alongside financial expenditure.\n- Offer verified carbon offset micro-contributions rounded up from shopping purchases.\n\nFunctional Requirements:\n- Interactive transaction list showing dollar cost and kg CO2 alongside each purchase.\n- Monthly carbon breakdown by category (Flights, Groceries, Fast Fashion, Fuel).\n- One-click certified tree planting / renewable project offset contribution.\n\nConstraints:\nStandardized carbon coefficient calculations; clearly distinguishes estimates from verified items.\n\nExpected Deliverables:\nModern banking app interface highlighting the carbon impact of daily purchases with offset actions.",
    "domain": "FinTech",
    "category": "FinTech",
    "difficulty": "medium",
    "requiredSkills": [
      "Data Mapping",
      "Carbon Accounting",
      "Open Banking",
      "React",
      "TypeScript"
    ],
    "tags": [
      "Green FinTech",
      "Sustainability",
      "Carbon Footprint",
      "Consumer Banking"
    ],
    "targetAudience": "Eco-conscious banking consumers and green neobank operators",
    "motivation": "Consumers want to reduce their environmental impact but have no visibility into how their daily spending drives emissions.",
    "objectives": [
      "Map merchant category codes and line-item purchases to standard carbon emission factors (exiobase / GHG protocol).",
      "Display monthly carbon budget progress alongside financial expenditure.",
      "Offer verified carbon offset micro-contributions rounded up from shopping purchases."
    ],
    "functionalRequirements": [
      "Interactive transaction list showing dollar cost and kg CO2 alongside each purchase.",
      "Monthly carbon breakdown by category (Flights, Groceries, Fast Fashion, Fuel).",
      "One-click certified tree planting / renewable project offset contribution."
    ],
    "constraints": "Standardized carbon coefficient calculations; clearly distinguishes estimates from verified items.",
    "expectedOutcome": "Modern banking app interface highlighting the carbon impact of daily purchases with offset actions.",
    "acceptanceCriteria": [
      "Accurately calculates carbon footprint across varied transaction types and displays category breakdown."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Carbon Calculation Methodology",
        "weight": 40,
        "description": "Sound alignment with GHG Protocol and merchant emission factors."
      },
      {
        "criterion": "Consumer Engagement & Education",
        "weight": 35,
        "description": "Positive behavioral encouragement rather than guilt-inducing design."
      },
      {
        "criterion": "Neobank UI Polish",
        "weight": 25,
        "description": "Clean, elegant modern fintech design."
      }
    ],
    "recommendedTechnologies": [
      "React",
      "TypeScript",
      "Recharts",
      "Tailwind CSS",
      "Zustand"
    ],
    "estimatedScope": "36 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_fin_06",
    "code": "FIN-06",
    "title": "Decentralized Escrow with Milestone Verification for Freelance Contracts",
    "summary": "A programmable multi-signature escrow protocol releasing funds progressively as verifiable milestones are delivered and accepted.",
    "description": "A programmable multi-signature escrow protocol releasing funds progressively as verifiable milestones are delivered and accepted.\n\nProblem Context & Motivation:\nFreelancers risk non-payment after weeks of work, while clients fear paying deposits to unvetted contractors who abandon projects.\n\nObjectives:\n- Lock project funds in an impartial cryptographic escrow vault prior to project kick-off.\n- Release staged payouts automatically upon client milestone approval.\n- Provide a structured dispute resolution mechanism with impartial third-party arbitration.\n\nFunctional Requirements:\n- Milestone creation builder detailing deliverables, deadlines, and payout percentages.\n- Work submission review interface with live code and artifact previews.\n- Dispute resolution panel allowing arbitrator to review contract terms and split funds fairly.\n\nConstraints:\nFunds can only be moved with 2-of-3 multi-party signatures (Client, Freelancer, Arbitrator).\n\nExpected Deliverables:\nInteractive contract escrow system where milestones are locked, submitted, approved, and disbursed.",
    "domain": "FinTech",
    "category": "FinTech",
    "difficulty": "hard",
    "requiredSkills": [
      "Smart Contracts / Escrow",
      "Cryptography",
      "State Machines",
      "React",
      "Node.js"
    ],
    "tags": [
      "Escrow",
      "Freelancing",
      "Smart Contracts",
      "Payments"
    ],
    "targetAudience": "Freelance software developers and remote global clients",
    "motivation": "Freelancers risk non-payment after weeks of work, while clients fear paying deposits to unvetted contractors who abandon projects.",
    "objectives": [
      "Lock project funds in an impartial cryptographic escrow vault prior to project kick-off.",
      "Release staged payouts automatically upon client milestone approval.",
      "Provide a structured dispute resolution mechanism with impartial third-party arbitration."
    ],
    "functionalRequirements": [
      "Milestone creation builder detailing deliverables, deadlines, and payout percentages.",
      "Work submission review interface with live code and artifact previews.",
      "Dispute resolution panel allowing arbitrator to review contract terms and split funds fairly."
    ],
    "constraints": "Funds can only be moved with 2-of-3 multi-party signatures (Client, Freelancer, Arbitrator).",
    "expectedOutcome": "Interactive contract escrow system where milestones are locked, submitted, approved, and disbursed.",
    "acceptanceCriteria": [
      "Successfully locks simulated funds, approves milestone 1 with payout, and resolves dispute on milestone 2."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Escrow State Machine Security",
        "weight": 45,
        "description": "Impenetrable multi-sig locking and fund safety."
      },
      {
        "criterion": "Milestone Management UX",
        "weight": 35,
        "description": "Clarity of contract deliverables and staged progress."
      },
      {
        "criterion": "Dispute Arbitration Design",
        "weight": 20,
        "description": "Fair and transparent evidence review process."
      }
    ],
    "recommendedTechnologies": [
      "React",
      "Node.js",
      "WebCrypto / Ethers.js",
      "Tailwind CSS",
      "Zustand"
    ],
    "estimatedScope": "48 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_fin_07",
    "code": "FIN-07",
    "title": "Real-Time Anti-Money Laundering (AML) Graph Anomaly Detector",
    "summary": "A financial intelligence platform that traverses transaction graphs to detect smurfing, layering, and circular money laundering rings.",
    "description": "A financial intelligence platform that traverses transaction graphs to detect smurfing, layering, and circular money laundering rings.\n\nProblem Context & Motivation:\nMoney launderers divide illicit funds across hundreds of small transfers (smurfing) to slip under reporting thresholds.\n\nObjectives:\n- Model bank accounts and fund transfers as a directed temporal multigraph.\n- Detect circular wash-trading loops and fan-in / fan-out smurfing topologies.\n- Generate automated Suspicious Activity Reports (SAR) with complete evidentiary trail.\n\nFunctional Requirements:\n- Interactive graph explorer showing accounts as nodes and transfers as directional edges.\n- Automated detection rules flagging circular fund movement and rapid passthrough velocity.\n- One-click Suspicious Activity Report (SAR) narrative generator.\n\nConstraints:\nTraverses 50,000 transactions and identifies laundering rings in under 3 seconds.\n\nExpected Deliverables:\nAML compliance workstation visualising flagged account rings and producing auditable SAR filings.",
    "domain": "FinTech",
    "category": "FinTech",
    "difficulty": "hard",
    "requiredSkills": [
      "Graph Algorithms",
      "AML Compliance",
      "Network Analysis",
      "Python",
      "React"
    ],
    "tags": [
      "RegTech",
      "AML",
      "Graph Analytics",
      "Financial Crime"
    ],
    "targetAudience": "Bank compliance officers and financial intelligence units (FIUs)",
    "motivation": "Money launderers divide illicit funds across hundreds of small transfers (smurfing) to slip under reporting thresholds.",
    "objectives": [
      "Model bank accounts and fund transfers as a directed temporal multigraph.",
      "Detect circular wash-trading loops and fan-in / fan-out smurfing topologies.",
      "Generate automated Suspicious Activity Reports (SAR) with complete evidentiary trail."
    ],
    "functionalRequirements": [
      "Interactive graph explorer showing accounts as nodes and transfers as directional edges.",
      "Automated detection rules flagging circular fund movement and rapid passthrough velocity.",
      "One-click Suspicious Activity Report (SAR) narrative generator."
    ],
    "constraints": "Traverses 50,000 transactions and identifies laundering rings in under 3 seconds.",
    "expectedOutcome": "AML compliance workstation visualising flagged account rings and producing auditable SAR filings.",
    "acceptanceCriteria": [
      "Identifies simulated circular money laundering loop and rapid fan-out structuring pattern."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Graph Pattern Detection",
        "weight": 45,
        "description": "Accuracy in uncovering complex layering and smurfing rings."
      },
      {
        "criterion": "Interactive Graph Visualization",
        "weight": 35,
        "description": "High-performance node exploration and filtering."
      },
      {
        "criterion": "Regulatory SAR Generation",
        "weight": 20,
        "description": "Compliant narrative formatting suitable for FinCEN review."
      }
    ],
    "recommendedTechnologies": [
      "Python",
      "NetworkX",
      "Cytoscape.js / React Flow",
      "FastAPI",
      "React"
    ],
    "estimatedScope": "48 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_fin_08",
    "code": "FIN-08",
    "title": "Buy-Now-Pay-Later (BNPL) Transparent Repayment Schedule & Risk Scoring",
    "summary": "An ethical installment loan engine that evaluates debt-to-income ratios and provides transparent, zero-penalty early payoff incentives.",
    "description": "An ethical installment loan engine that evaluates debt-to-income ratios and provides transparent, zero-penalty early payoff incentives.\n\nProblem Context & Motivation:\nPredatory BNPL apps trap young consumers in hidden late-fee spirals without assessing their aggregate debt across platforms.\n\nObjectives:\n- Assess consumer repayment capability using real-time cash flow underwriting.\n- Split purchase amount into transparent, zero-late-fee installment schedules.\n- Reward early repayments with cash-back incentives and credit-building points.\n\nFunctional Requirements:\n- Checkout widget demonstrating seamless 'Pay in 4' installment selection.\n- Customer portal with interactive payment schedule calendar and early-payoff discounts.\n- Merchant analytics dashboard tracking conversion lift and default rates.\n\nConstraints:\nZero hidden compound interest; clear upfront disclosure of all repayment milestones.\n\nExpected Deliverables:\nInteractive e-commerce checkout integration and consumer installment management portal.",
    "domain": "FinTech",
    "category": "FinTech",
    "difficulty": "medium",
    "requiredSkills": [
      "Underwriting",
      "Payment Schedules",
      "Financial Modeling",
      "React",
      "Node.js"
    ],
    "tags": [
      "FinTech",
      "BNPL",
      "Responsible Lending",
      "Payments"
    ],
    "targetAudience": "E-commerce shoppers seeking ethical financing and merchants offering installment plans",
    "motivation": "Predatory BNPL apps trap young consumers in hidden late-fee spirals without assessing their aggregate debt across platforms.",
    "objectives": [
      "Assess consumer repayment capability using real-time cash flow underwriting.",
      "Split purchase amount into transparent, zero-late-fee installment schedules.",
      "Reward early repayments with cash-back incentives and credit-building points."
    ],
    "functionalRequirements": [
      "Checkout widget demonstrating seamless 'Pay in 4' installment selection.",
      "Customer portal with interactive payment schedule calendar and early-payoff discounts.",
      "Merchant analytics dashboard tracking conversion lift and default rates."
    ],
    "constraints": "Zero hidden compound interest; clear upfront disclosure of all repayment milestones.",
    "expectedOutcome": "Interactive e-commerce checkout integration and consumer installment management portal.",
    "acceptanceCriteria": [
      "Calculates exact installment schedules and demonstrates early payoff incentive bonus."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Ethical Lending Architecture",
        "weight": 40,
        "description": "Absence of predatory penalty loops and clear disclosures."
      },
      {
        "criterion": "Schedule Flexibility & Autopay",
        "weight": 35,
        "description": "Robust handling of payment date rescheduling and early payoffs."
      },
      {
        "criterion": "Consumer Dashboard Aesthetics",
        "weight": 25,
        "description": "Empowering, transparent financial schedule overview."
      }
    ],
    "recommendedTechnologies": [
      "React",
      "TypeScript",
      "Node.js",
      "Express",
      "Tailwind CSS"
    ],
    "estimatedScope": "36 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_fin_09",
    "code": "FIN-09",
    "title": "Algorithmic Micro-Lending Pool for Agricultural Cooperatives",
    "summary": "A peer-to-peer seasonal lending protocol matching rural agricultural cooperatives with impact investors based on verified harvest yields.",
    "description": "A peer-to-peer seasonal lending protocol matching rural agricultural cooperatives with impact investors based on verified harvest yields.\n\nProblem Context & Motivation:\nCommercial banks refuse agricultural loans to smallholder farmers due to perceived weather risk, forcing them into loan shark traps.\n\nObjectives:\n- Pool capital from impact investors into seasonal crop cultivation funds.\n- Underwrite agricultural cooperatives using satellite crop history and cooperative peer guarantees.\n- Disburse funds tied to seasonal cultivation milestones (seeds, fertilizer, harvesting).\n\nFunctional Requirements:\n- Cooperative profile with verified historical crop yield records and member roster.\n- Investor portal detailing expected seasonal yield returns and social impact metrics.\n- Milestone disbursement tracker tied to seasonal planting stages.\n\nConstraints:\nTransparent fee structure; flexible grace periods matching real crop harvest cycles.\n\nExpected Deliverables:\nLending marketplace connecting agricultural cooperatives with seasonal working capital investors.",
    "domain": "FinTech",
    "category": "FinTech",
    "difficulty": "medium",
    "requiredSkills": [
      "Lending Protocols",
      "Agricultural Economics",
      "Risk Modeling",
      "React",
      "Node.js"
    ],
    "tags": [
      "Microfinance",
      "AgriTech",
      "Impact Investing",
      "Financial Inclusion"
    ],
    "targetAudience": "Smallholder farming cooperatives and ESG impact investment funds",
    "motivation": "Commercial banks refuse agricultural loans to smallholder farmers due to perceived weather risk, forcing them into loan shark traps.",
    "objectives": [
      "Pool capital from impact investors into seasonal crop cultivation funds.",
      "Underwrite agricultural cooperatives using satellite crop history and cooperative peer guarantees.",
      "Disburse funds tied to seasonal cultivation milestones (seeds, fertilizer, harvesting)."
    ],
    "functionalRequirements": [
      "Cooperative profile with verified historical crop yield records and member roster.",
      "Investor portal detailing expected seasonal yield returns and social impact metrics.",
      "Milestone disbursement tracker tied to seasonal planting stages."
    ],
    "constraints": "Transparent fee structure; flexible grace periods matching real crop harvest cycles.",
    "expectedOutcome": "Lending marketplace connecting agricultural cooperatives with seasonal working capital investors.",
    "acceptanceCriteria": [
      "Matches simulated farming co-op with investment pool and manages staged disbursement schedule."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Agricultural Risk Modeling",
        "weight": 40,
        "description": "Incorporating crop cycles and weather buffers into repayment terms."
      },
      {
        "criterion": "Investor Transparency",
        "weight": 35,
        "description": "Clear impact reporting and return metrics."
      },
      {
        "criterion": "Cooperative Accessibility",
        "weight": 25,
        "description": "Simple interface accessible to rural cooperative leaders."
      }
    ],
    "recommendedTechnologies": [
      "React",
      "Node.js",
      "Tailwind CSS",
      "Recharts",
      "PostgreSQL"
    ],
    "estimatedScope": "36 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_fin_10",
    "code": "FIN-10",
    "title": "Regulatory Reporting Automation Engine for Cross-Border Financial Compliance",
    "summary": "An automated compliance data pipeline that validates banking ledger entries and generates jurisdictional regulatory filings (FATCA, CRS).",
    "description": "An automated compliance data pipeline that validates banking ledger entries and generates jurisdictional regulatory filings (FATCA, CRS).\n\nProblem Context & Motivation:\nFinancial institutions face millions in regulatory fines when international tax and compliance filings contain manual schema errors.\n\nObjectives:\n- Extract tax residency and account balance records from core banking databases.\n- Validate client information against Common Reporting Standard (CRS) and FATCA rules.\n- Generate digitally signed, schema-validated XML regulatory submissions.\n\nFunctional Requirements:\n- Banking ledger CSV/JSON upload with automated tax residency classification.\n- Pre-flight compliance validator flagging missing Tax ID Numbers (TIN) or mismatching names.\n- Export utility producing official IRS/OECD compliant XML reporting packages.\n\nConstraints:\nZero schema validation errors against official OECD XML schema definitions.\n\nExpected Deliverables:\nCompliance portal that validates financial account batches, flags discrepancies, and exports certified regulatory XML.",
    "domain": "FinTech",
    "category": "FinTech",
    "difficulty": "hard",
    "requiredSkills": [
      "Regulatory Compliance",
      "XML/JSON Validation",
      "Data Pipelines",
      "Python",
      "React"
    ],
    "tags": [
      "RegTech",
      "Tax Compliance",
      "Banking",
      "Automation"
    ],
    "targetAudience": "Bank compliance departments, tax consultants, and financial auditors",
    "motivation": "Financial institutions face millions in regulatory fines when international tax and compliance filings contain manual schema errors.",
    "objectives": [
      "Extract tax residency and account balance records from core banking databases.",
      "Validate client information against Common Reporting Standard (CRS) and FATCA rules.",
      "Generate digitally signed, schema-validated XML regulatory submissions."
    ],
    "functionalRequirements": [
      "Banking ledger CSV/JSON upload with automated tax residency classification.",
      "Pre-flight compliance validator flagging missing Tax ID Numbers (TIN) or mismatching names.",
      "Export utility producing official IRS/OECD compliant XML reporting packages."
    ],
    "constraints": "Zero schema validation errors against official OECD XML schema definitions.",
    "expectedOutcome": "Compliance portal that validates financial account batches, flags discrepancies, and exports certified regulatory XML.",
    "acceptanceCriteria": [
      "Successfully validates 500+ mock banking records against CRS rules and flags non-compliant accounts."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Regulatory Schema Precision",
        "weight": 45,
        "description": "Strict conformance to international OECD/IRS schema specifications."
      },
      {
        "criterion": "Pre-Flight Error Highlighting",
        "weight": 35,
        "description": "Clear explanations of why specific records failed validation."
      },
      {
        "criterion": "Audit Trail & Verification",
        "weight": 20,
        "description": "Traceability of every generated filing back to source ledger entries."
      }
    ],
    "recommendedTechnologies": [
      "Python",
      "FastAPI",
      "React",
      "XML Validation (lxml)",
      "Tailwind CSS"
    ],
    "estimatedScope": "48 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_agri_01",
    "code": "AGRI-01",
    "title": "Satellite & Drone Crop Health Index (NDVI) Soil Moisture Analyzer",
    "summary": "A multispectral satellite imagery analyzer computing Normalized Difference Vegetation Index (NDVI) to detect crop water stress and nitrogen deficiency.",
    "description": "A multispectral satellite imagery analyzer computing Normalized Difference Vegetation Index (NDVI) to detect crop water stress and nitrogen deficiency.\n\nProblem Context & Motivation:\nUnder-irrigation stunts crop yields while over-irrigation depletes groundwater; farmers need field-level visibility without walking thousands of acres.\n\nObjectives:\n- Ingest multispectral satellite bands (Near-Infrared and Red) from Sentinel-2.\n- Compute pixel-wise NDVI and NDWI (Normalized Difference Water Index) maps.\n- Delineate specific field zones experiencing severe drought stress or nutrient deficiency.\n\nFunctional Requirements:\n- Interactive map allowing farmers to draw farm boundaries and inspect satellite layers.\n- Temporal NDVI timeline chart tracking crop vegetative vigor week by week.\n- Variable-rate fertilizer and irrigation prescription map export.\n\nConstraints:\nProcesses multi-band GeoTIFF satellite files in under 5 seconds.\n\nExpected Deliverables:\nWeb application where users select farm parcels to view color-coded NDVI crop health maps and historical trends.",
    "domain": "Agriculture and Sustainability",
    "category": "Agriculture and Sustainability",
    "difficulty": "hard",
    "requiredSkills": [
      "Geospatial Analysis",
      "Rasterio",
      "NDVI",
      "Python",
      "Leaflet"
    ],
    "tags": [
      "AgriTech",
      "Remote Sensing",
      "Satellite",
      "Precision Agriculture"
    ],
    "targetAudience": "Agronomists, large farm managers, and agricultural insurance adjusters",
    "motivation": "Under-irrigation stunts crop yields while over-irrigation depletes groundwater; farmers need field-level visibility without walking thousands of acres.",
    "objectives": [
      "Ingest multispectral satellite bands (Near-Infrared and Red) from Sentinel-2.",
      "Compute pixel-wise NDVI and NDWI (Normalized Difference Water Index) maps.",
      "Delineate specific field zones experiencing severe drought stress or nutrient deficiency."
    ],
    "functionalRequirements": [
      "Interactive map allowing farmers to draw farm boundaries and inspect satellite layers.",
      "Temporal NDVI timeline chart tracking crop vegetative vigor week by week.",
      "Variable-rate fertilizer and irrigation prescription map export."
    ],
    "constraints": "Processes multi-band GeoTIFF satellite files in under 5 seconds.",
    "expectedOutcome": "Web application where users select farm parcels to view color-coded NDVI crop health maps and historical trends.",
    "acceptanceCriteria": [
      "Correctly calculates NDVI raster values and highlights water-stressed zones on test satellite images."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Remote Sensing Accuracy",
        "weight": 45,
        "description": "Mathematical correctness of spectral index calculations."
      },
      {
        "criterion": "Geospatial Map Visualization",
        "weight": 35,
        "description": "Fluid zoom and pan of high-resolution raster layers on Leaflet/Mapbox."
      },
      {
        "criterion": "Agronomic Prescription Export",
        "weight": 20,
        "description": "Practical utility of generated fertilizer and irrigation recommendations."
      }
    ],
    "recommendedTechnologies": [
      "Python",
      "Rasterio / GDAL",
      "FastAPI",
      "Leaflet",
      "React"
    ],
    "estimatedScope": "48 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_agri_02",
    "code": "AGRI-02",
    "title": "Precision Irrigation Controller Driven by Micro-Climate Weather Feeds",
    "summary": "An automated irrigation scheduling engine combining IoT soil moisture probes with local evapo-transpiration forecasts to conserve water.",
    "description": "An automated irrigation scheduling engine combining IoT soil moisture probes with local evapo-transpiration forecasts to conserve water.\n\nProblem Context & Motivation:\nAgriculture accounts for 70% of global freshwater withdrawals, with up to 40% wasted through rigid timer-based irrigation.\n\nObjectives:\n- Calculate daily crop evapotranspiration (Penman-Monteith equation) from local weather metrics.\n- Blend real-time soil moisture probe readings with 48-hour rain forecasts.\n- Generate automated valve open/close schedules that deliver the exact water deficit required.\n\nFunctional Requirements:\n- Sensor telemetry dashboard showing soil moisture tension across root depths.\n- Automated smart schedule calendar adjusting valve runtimes before expected rainfall.\n- Water savings counter estimating gallons and dollars saved compared to legacy timers.\n\nConstraints:\nSafety override prevents under-watering during heatwave conditions.\n\nExpected Deliverables:\nInteractive irrigation console that dynamically updates watering runtimes based on simulated sensor and rain events.",
    "domain": "Agriculture and Sustainability",
    "category": "Agriculture and Sustainability",
    "difficulty": "medium",
    "requiredSkills": [
      "IoT",
      "Weather APIs",
      "Evapotranspiration (ET0)",
      "React",
      "Node.js"
    ],
    "tags": [
      "AgriTech",
      "Water Conservation",
      "IoT",
      "Sustainability"
    ],
    "targetAudience": "Vineyard managers, orchard growers, and commercial greenhouse operators",
    "motivation": "Agriculture accounts for 70% of global freshwater withdrawals, with up to 40% wasted through rigid timer-based irrigation.",
    "objectives": [
      "Calculate daily crop evapotranspiration (Penman-Monteith equation) from local weather metrics.",
      "Blend real-time soil moisture probe readings with 48-hour rain forecasts.",
      "Generate automated valve open/close schedules that deliver the exact water deficit required."
    ],
    "functionalRequirements": [
      "Sensor telemetry dashboard showing soil moisture tension across root depths.",
      "Automated smart schedule calendar adjusting valve runtimes before expected rainfall.",
      "Water savings counter estimating gallons and dollars saved compared to legacy timers."
    ],
    "constraints": "Safety override prevents under-watering during heatwave conditions.",
    "expectedOutcome": "Interactive irrigation console that dynamically updates watering runtimes based on simulated sensor and rain events.",
    "acceptanceCriteria": [
      "Automatically cancels scheduled irrigation when simulated rain forecast exceeds 15mm."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Agronomic Water Balance Model",
        "weight": 40,
        "description": "Sound calculation of crop water requirements and soil moisture depletion."
      },
      {
        "criterion": "Weather Forecast Integration",
        "weight": 35,
        "description": "Intelligent delay of watering cycles ahead of rain."
      },
      {
        "criterion": "Farm Operator Interface",
        "weight": 25,
        "description": "Clear valve schedule view and historical water savings metrics."
      }
    ],
    "recommendedTechnologies": [
      "React",
      "Node.js",
      "Recharts",
      "Tailwind CSS",
      "OpenWeatherMap API"
    ],
    "estimatedScope": "36 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_agri_03",
    "code": "AGRI-03",
    "title": "Farm-to-Fork Provenance & Temperature Log Tracking with QR Codes",
    "summary": "An organic supply chain transparency platform recording cold-chain temperature logs and harvest provenance, accessible to consumers via QR code.",
    "description": "An organic supply chain transparency platform recording cold-chain temperature logs and harvest provenance, accessible to consumers via QR code.\n\nProblem Context & Motivation:\nFoodborne illness outbreaks sicken millions while consumers remain skeptical of unverified 'organic' or 'locally sourced' marketing claims.\n\nObjectives:\n- Record batch harvest data (farm origin, harvest date, organic certifications).\n- Log continuous refrigerated transport temperature telemetry from IoT loggers.\n- Generate consumer QR codes revealing the complete farm-to-shelf journey and cold-chain compliance.\n\nFunctional Requirements:\n- Producer batch creation form attaching harvest certificates and GPS farm coordinates.\n- Transit temperature breach detector flagging batches that exceeded 4°C for over 2 hours.\n- Mobile-responsive consumer QR landing page showing interactive journey timeline.\n\nConstraints:\nImmutable event history; consumer landing page loads in under 1 second.\n\nExpected Deliverables:\nSupply chain management portal and consumer-facing food journey verification page.",
    "domain": "Agriculture and Sustainability",
    "category": "Agriculture and Sustainability",
    "difficulty": "medium",
    "requiredSkills": [
      "Supply Chain",
      "QR Code Generation",
      "IoT Telemetry",
      "React",
      "Node.js"
    ],
    "tags": [
      "Food Safety",
      "Supply Chain",
      "Provenance",
      "Sustainability"
    ],
    "targetAudience": "Organic specialty food brands, grocers, and conscientious consumers",
    "motivation": "Foodborne illness outbreaks sicken millions while consumers remain skeptical of unverified 'organic' or 'locally sourced' marketing claims.",
    "objectives": [
      "Record batch harvest data (farm origin, harvest date, organic certifications).",
      "Log continuous refrigerated transport temperature telemetry from IoT loggers.",
      "Generate consumer QR codes revealing the complete farm-to-shelf journey and cold-chain compliance."
    ],
    "functionalRequirements": [
      "Producer batch creation form attaching harvest certificates and GPS farm coordinates.",
      "Transit temperature breach detector flagging batches that exceeded 4°C for over 2 hours.",
      "Mobile-responsive consumer QR landing page showing interactive journey timeline."
    ],
    "constraints": "Immutable event history; consumer landing page loads in under 1 second.",
    "expectedOutcome": "Supply chain management portal and consumer-facing food journey verification page.",
    "acceptanceCriteria": [
      "Scans product QR code, displays complete journey timeline, and flags temperature violation."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Cold-Chain Integrity Monitoring",
        "weight": 40,
        "description": "Detection and visual highlighting of temperature excursions."
      },
      {
        "criterion": "Consumer Storytelling UX",
        "weight": 35,
        "description": "Engaging, transparent, mobile-first farm story presentation."
      },
      {
        "criterion": "Batch Traceability Speed",
        "weight": 25,
        "description": "Rapid end-to-end recall lookup for food safety inspectors."
      }
    ],
    "recommendedTechnologies": [
      "React",
      "Node.js",
      "Express",
      "QRCode.react",
      "Tailwind CSS"
    ],
    "estimatedScope": "36 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_agri_04",
    "code": "AGRI-04",
    "title": "Automated Pest & Crop Disease Diagnosis from Smartphone Leaf Images",
    "summary": "An on-device computer vision diagnostic tool that identifies crop leaf diseases (blight, rust, mildew) and recommends organic treatment protocols.",
    "description": "An on-device computer vision diagnostic tool that identifies crop leaf diseases (blight, rust, mildew) and recommends organic treatment protocols.\n\nProblem Context & Motivation:\nSmallholder farmers lose 30-40% of their harvest to treatable plant diseases due to lack of timely access to trained agronomists.\n\nObjectives:\n- Train a convolutional vision model classifying 30+ common crop leaf blights and pest infestations.\n- Provide localized, affordable, and organic treatment recommendations.\n- Map disease outbreaks geographically to alert neighboring farming communities.\n\nFunctional Requirements:\n- Smartphone camera image upload with real-time leaf centering guides.\n- Instant diagnosis with confidence percentage and bounding box heatmaps.\n- Step-by-step treatment guide detailing organic sprays and cultural practices.\n\nConstraints:\nWorks offline via lightweight on-device model (< 20MB); inference < 1 second.\n\nExpected Deliverables:\nMobile web application that diagnoses crop diseases from photos and displays treatment protocols.",
    "domain": "Agriculture and Sustainability",
    "category": "Agriculture and Sustainability",
    "difficulty": "hard",
    "requiredSkills": [
      "Computer Vision",
      "Mobile ML",
      "Transfer Learning",
      "React",
      "Python"
    ],
    "tags": [
      "AgriTech",
      "Computer Vision",
      "Crop Protection",
      "Mobile AI"
    ],
    "targetAudience": "Smallholder farmers, agricultural extension workers, and home gardeners",
    "motivation": "Smallholder farmers lose 30-40% of their harvest to treatable plant diseases due to lack of timely access to trained agronomists.",
    "objectives": [
      "Train a convolutional vision model classifying 30+ common crop leaf blights and pest infestations.",
      "Provide localized, affordable, and organic treatment recommendations.",
      "Map disease outbreaks geographically to alert neighboring farming communities."
    ],
    "functionalRequirements": [
      "Smartphone camera image upload with real-time leaf centering guides.",
      "Instant diagnosis with confidence percentage and bounding box heatmaps.",
      "Step-by-step treatment guide detailing organic sprays and cultural practices."
    ],
    "constraints": "Works offline via lightweight on-device model (< 20MB); inference < 1 second.",
    "expectedOutcome": "Mobile web application that diagnoses crop diseases from photos and displays treatment protocols.",
    "acceptanceCriteria": [
      "Accurately identifies tomato early blight, potato late blight, and corn rust on test images."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Diagnostic Accuracy & Granularity",
        "weight": 45,
        "description": "Distinguishing look-alike diseases and nutrient deficiencies."
      },
      {
        "criterion": "Treatment Actionability",
        "weight": 35,
        "description": "Practical, affordable, and eco-friendly treatment advice."
      },
      {
        "criterion": "Low-Connectivity Mobile UX",
        "weight": 20,
        "description": "Fast, accessible mobile experience for field conditions."
      }
    ],
    "recommendedTechnologies": [
      "TensorFlow.js / PyTorch",
      "React",
      "FastAPI",
      "Tailwind CSS"
    ],
    "estimatedScope": "48 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_agri_05",
    "code": "AGRI-05",
    "title": "Community Food Rescue & Surplus Redistribution Logistics Platform",
    "summary": "A real-time logistics coordination app matching commercial kitchen food surplus with nearby shelters and volunteer delivery drivers.",
    "description": "A real-time logistics coordination app matching commercial kitchen food surplus with nearby shelters and volunteer delivery drivers.\n\nProblem Context & Motivation:\nOne-third of all food produced is wasted in commercial kitchens while 1 in 8 community members face food insecurity.\n\nObjectives:\n- Allow restaurants to post perishable food surplus batches with photo, weight, and shelf-life.\n- Match surplus with local food shelters based on dietary capacity and refrigeration facilities.\n- Dispatch nearby volunteer drivers with optimized multi-stop pickup and drop-off routes.\n\nFunctional Requirements:\n- Donor food posting interface taking less than 45 seconds to list a surplus batch.\n- Shelter intake dashboard accepting or declining donations based on storage capacity.\n- Volunteer driver map providing turnkey GPS navigation and delivery confirmation.\n\nConstraints:\nPerishable food matched and assigned to a driver within 30 minutes of posting.\n\nExpected Deliverables:\nThree-sided web platform (Donor, Shelter, Volunteer) executing real-time food rescue workflows.",
    "domain": "Agriculture and Sustainability",
    "category": "Agriculture and Sustainability",
    "difficulty": "medium",
    "requiredSkills": [
      "Routing Optimization",
      "Geospatial",
      "Real-Time Matching",
      "React",
      "Node.js"
    ],
    "tags": [
      "Food Waste",
      "Logistics",
      "Social Impact",
      "Zero Waste"
    ],
    "targetAudience": "Restaurants, grocery store managers, food banks, and volunteer drivers",
    "motivation": "One-third of all food produced is wasted in commercial kitchens while 1 in 8 community members face food insecurity.",
    "objectives": [
      "Allow restaurants to post perishable food surplus batches with photo, weight, and shelf-life.",
      "Match surplus with local food shelters based on dietary capacity and refrigeration facilities.",
      "Dispatch nearby volunteer drivers with optimized multi-stop pickup and drop-off routes."
    ],
    "functionalRequirements": [
      "Donor food posting interface taking less than 45 seconds to list a surplus batch.",
      "Shelter intake dashboard accepting or declining donations based on storage capacity.",
      "Volunteer driver map providing turnkey GPS navigation and delivery confirmation."
    ],
    "constraints": "Perishable food matched and assigned to a driver within 30 minutes of posting.",
    "expectedOutcome": "Three-sided web platform (Donor, Shelter, Volunteer) executing real-time food rescue workflows.",
    "acceptanceCriteria": [
      "Posts a surplus batch, matches with qualified shelter, and dispatches driver with route."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Matching & Dispatch Efficiency",
        "weight": 40,
        "description": "Speed of pairing perishable food with appropriate recipient shelters."
      },
      {
        "criterion": "Multi-Persona Usability",
        "weight": 35,
        "description": "Frictionless flows for busy chefs and volunteer couriers."
      },
      {
        "criterion": "Impact Metrics Reporting",
        "weight": 25,
        "description": "Pounds of food rescued and CO2 emissions averted."
      }
    ],
    "recommendedTechnologies": [
      "React",
      "Node.js",
      "Socket.io",
      "Leaflet",
      "Tailwind CSS"
    ],
    "estimatedScope": "36 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_agri_06",
    "code": "AGRI-06",
    "title": "Urban Rooftop Hydroponic Automation System with Nutrient Dosing",
    "summary": "An IoT monitoring and automated peristaltic pump control interface managing pH, electrical conductivity (EC), and lighting for vertical farms.",
    "description": "An IoT monitoring and automated peristaltic pump control interface managing pH, electrical conductivity (EC), and lighting for vertical farms.\n\nProblem Context & Motivation:\nHydroponic crops yield 10x more food per square meter but fail rapidly if reservoir pH or nutrient salt levels drift out of balance.\n\nObjectives:\n- Monitor continuous pH, electrical conductivity (EC), and water temperature sensor readings.\n- Trigger automated micro-dosing pump cycles (pH Up, pH Down, Nutrient A/B) to maintain target ranges.\n- Coordinate LED grow-light photoperiod timers optimized for leafy greens.\n\nFunctional Requirements:\n- Real-time reservoir health gauge showing pH and EC within optimal growth bands.\n- Manual and automated dosing overrides with safety lockout preventing over-acidification.\n- Harvest cycle log tracking days-to-harvest and nutrient consumption costs.\n\nConstraints:\nSafety interlock prevents pump from dosing more than 50ml per hour.\n\nExpected Deliverables:\nInteractive hydroponic controller dashboard showing live reservoir telemetry and automated dosing actions.",
    "domain": "Agriculture and Sustainability",
    "category": "Agriculture and Sustainability",
    "difficulty": "medium",
    "requiredSkills": [
      "IoT Control",
      "Telemetry",
      "State Machines",
      "React",
      "Node.js"
    ],
    "tags": [
      "Hydroponics",
      "Urban Farming",
      "IoT",
      "CleanTech"
    ],
    "targetAudience": "Urban vertical farmers, commercial greenhouse growers, and school labs",
    "motivation": "Hydroponic crops yield 10x more food per square meter but fail rapidly if reservoir pH or nutrient salt levels drift out of balance.",
    "objectives": [
      "Monitor continuous pH, electrical conductivity (EC), and water temperature sensor readings.",
      "Trigger automated micro-dosing pump cycles (pH Up, pH Down, Nutrient A/B) to maintain target ranges.",
      "Coordinate LED grow-light photoperiod timers optimized for leafy greens."
    ],
    "functionalRequirements": [
      "Real-time reservoir health gauge showing pH and EC within optimal growth bands.",
      "Manual and automated dosing overrides with safety lockout preventing over-acidification.",
      "Harvest cycle log tracking days-to-harvest and nutrient consumption costs."
    ],
    "constraints": "Safety interlock prevents pump from dosing more than 50ml per hour.",
    "expectedOutcome": "Interactive hydroponic controller dashboard showing live reservoir telemetry and automated dosing actions.",
    "acceptanceCriteria": [
      "Detects simulated low pH, triggers calculated pH-Up dosing cycle, and stabilizes reading."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Control Loop Stability",
        "weight": 40,
        "description": "Smooth stabilization of pH and EC without wild oscillations."
      },
      {
        "criterion": "Safety Interlocks",
        "weight": 35,
        "description": "Fail-safes preventing toxic over-dosing."
      },
      {
        "criterion": "Grower Telemetry UX",
        "weight": 25,
        "description": "Clear, responsive graphical gauges and growth logging."
      }
    ],
    "recommendedTechnologies": [
      "React",
      "Node.js",
      "WebSockets",
      "Recharts",
      "Tailwind CSS"
    ],
    "estimatedScope": "36 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_agri_07",
    "code": "AGRI-07",
    "title": "Carbon Sequestration Verification & Soil Organic Carbon Estimator",
    "summary": "A regenerative agriculture platform calculating verifiable soil organic carbon (SOC) sequestration from satellite cover crop history and soil tests.",
    "description": "A regenerative agriculture platform calculating verifiable soil organic carbon (SOC) sequestration from satellite cover crop history and soil tests.\n\nProblem Context & Motivation:\nFarmers adopting soil health practices (cover crops, no-till) struggle to qualify for carbon credits due to expensive physical soil sampling.\n\nObjectives:\n- Model soil organic carbon accumulation using the RothC / DNDC biogeochemical framework.\n- Verify cover crop coverage and tillage practices using historical satellite vegetation data.\n- Generate auditable Measurement, Reporting, and Verification (MRV) packages for carbon registries.\n\nFunctional Requirements:\n- Field parcel boundary selector with soil type and historical crop rotation inputs.\n- Carbon credit projection calculator estimating metric tons of CO2 sequestered annually.\n- Audit dossier generator complete with satellite verification evidence.\n\nConstraints:\nConservatively discounts uncertainty bounds (95% confidence interval).\n\nExpected Deliverables:\nRegenerative farm carbon portal that estimates soil sequestration and generates verifiable credit packages.",
    "domain": "Agriculture and Sustainability",
    "category": "Agriculture and Sustainability",
    "difficulty": "hard",
    "requiredSkills": [
      "Biogeochemical Modeling",
      "Geospatial",
      "Carbon Markets",
      "Python",
      "React"
    ],
    "tags": [
      "Carbon Credits",
      "Regenerative Agriculture",
      "ClimateTech",
      "MRV"
    ],
    "targetAudience": "Regenerative farmers, carbon credit registries, and corporate offset buyers",
    "motivation": "Farmers adopting soil health practices (cover crops, no-till) struggle to qualify for carbon credits due to expensive physical soil sampling.",
    "objectives": [
      "Model soil organic carbon accumulation using the RothC / DNDC biogeochemical framework.",
      "Verify cover crop coverage and tillage practices using historical satellite vegetation data.",
      "Generate auditable Measurement, Reporting, and Verification (MRV) packages for carbon registries."
    ],
    "functionalRequirements": [
      "Field parcel boundary selector with soil type and historical crop rotation inputs.",
      "Carbon credit projection calculator estimating metric tons of CO2 sequestered annually.",
      "Audit dossier generator complete with satellite verification evidence."
    ],
    "constraints": "Conservatively discounts uncertainty bounds (95% confidence interval).",
    "expectedOutcome": "Regenerative farm carbon portal that estimates soil sequestration and generates verifiable credit packages.",
    "acceptanceCriteria": [
      "Calculates soil organic carbon accumulation and validates cover-crop satellite evidence on test farm."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Biogeochemical Modeling Rigor",
        "weight": 45,
        "description": "Scientific defensibility of carbon accumulation estimates."
      },
      {
        "criterion": "Satellite Evidence Verification",
        "weight": 35,
        "description": "Proof of cover-crop adoption over multi-year satellite timeline."
      },
      {
        "criterion": "MRV Package Export",
        "weight": 20,
        "description": "Compliance with voluntary carbon market registry standards."
      }
    ],
    "recommendedTechnologies": [
      "Python",
      "FastAPI",
      "React",
      "Leaflet",
      "Tailwind CSS"
    ],
    "estimatedScope": "48 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_agri_08",
    "code": "AGRI-08",
    "title": "Solar Irrigation Pump Fleet Telemetry & Preventive Maintenance App",
    "summary": "A remote telemetry monitoring platform for off-grid solar-powered irrigation pumps in rural farming cooperatives.",
    "description": "A remote telemetry monitoring platform for off-grid solar-powered irrigation pumps in rural farming cooperatives.\n\nProblem Context & Motivation:\nOff-grid solar pumps installed in remote villages often sit idle for months when minor inverter or sediment clogs go unreported.\n\nObjectives:\n- Monitor PV voltage, pump current draw, and water flow rate telemetry in real time.\n- Detect pump cavitation, dry running, and solar panel dust soiling.\n- Dispatch local cooperative technicians with specific diagnostic repair instructions.\n\nFunctional Requirements:\n- Fleet map displaying active, warning, and offline solar pump installations.\n- Live solar irradiance vs. water pumping curve visualizer.\n- Automated SMS/Email alert to local technician when water flow drops below expected solar output.\n\nConstraints:\nOperates over low-bandwidth cellular telemetry (payload < 500 bytes per ping).\n\nExpected Deliverables:\nSolar pump fleet monitoring console displaying live asset health and maintenance alerts.",
    "domain": "Agriculture and Sustainability",
    "category": "Agriculture and Sustainability",
    "difficulty": "medium",
    "requiredSkills": [
      "IoT Telemetry",
      "Solar PV Modeling",
      "Preventive Maintenance",
      "React",
      "Node.js"
    ],
    "tags": [
      "Solar Energy",
      "AgriTech",
      "CleanTech",
      "Rural Development"
    ],
    "targetAudience": "Solar pump manufacturers, agricultural cooperatives, and micro-utility operators",
    "motivation": "Off-grid solar pumps installed in remote villages often sit idle for months when minor inverter or sediment clogs go unreported.",
    "objectives": [
      "Monitor PV voltage, pump current draw, and water flow rate telemetry in real time.",
      "Detect pump cavitation, dry running, and solar panel dust soiling.",
      "Dispatch local cooperative technicians with specific diagnostic repair instructions."
    ],
    "functionalRequirements": [
      "Fleet map displaying active, warning, and offline solar pump installations.",
      "Live solar irradiance vs. water pumping curve visualizer.",
      "Automated SMS/Email alert to local technician when water flow drops below expected solar output."
    ],
    "constraints": "Operates over low-bandwidth cellular telemetry (payload < 500 bytes per ping).",
    "expectedOutcome": "Solar pump fleet monitoring console displaying live asset health and maintenance alerts.",
    "acceptanceCriteria": [
      "Detects simulated pump blockage (high current, zero flow) and generates maintenance ticket."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Fault Detection Logic",
        "weight": 40,
        "description": "Accurate distinction between low sunlight and mechanical pump failure."
      },
      {
        "criterion": "Fleet Management Clarity",
        "weight": 35,
        "description": "Intuitive geographical map and health status categorization."
      },
      {
        "criterion": "Rural Maintenance Workflow",
        "weight": 25,
        "description": "Actionable repair checklists for field technicians."
      }
    ],
    "recommendedTechnologies": [
      "React",
      "Node.js",
      "Express",
      "Leaflet",
      "Tailwind CSS"
    ],
    "estimatedScope": "36 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_agri_09",
    "code": "AGRI-09",
    "title": "Livestock Health Ear-Tag Sensor Telemetry & Heat Detection Monitor",
    "summary": "A dairy farm herd management dashboard analyzing ear-tag accelerometer and temperature sensors to detect estrus (heat) and early mastitis.",
    "description": "A dairy farm herd management dashboard analyzing ear-tag accelerometer and temperature sensors to detect estrus (heat) and early mastitis.\n\nProblem Context & Motivation:\nMissing a dairy cow's 12-hour estrus window costs farmers $250+ in lost milk production and delayed reproduction cycles.\n\nObjectives:\n- Process 3-axis ear-tag accelerometer data to measure rumination time and restlessness activity.\n- Identify spikes in movement indicating estrus (heat) cycles with optimal insemination timing windows.\n- Detect drops in rumination time signaling early sub-clinical illness.\n\nFunctional Requirements:\n- Herd overview dashboard highlighting cows currently in optimal breeding heat.\n- Individual cow timeline tracking rumination hours, feeding time, and body temperature.\n- Push notification alerting farm manager to inseminate specific cow numbers within a 6-hour window.\n\nConstraints:\nFalse positive estrus rate < 5% to avoid wasted veterinary insemination visits.\n\nExpected Deliverables:\nDairy herd management application showing live sensor telemetry, heat alerts, and health warnings.",
    "domain": "Agriculture and Sustainability",
    "category": "Agriculture and Sustainability",
    "difficulty": "medium",
    "requiredSkills": [
      "Time Series",
      "Anomaly Detection",
      "IoT",
      "React",
      "Node.js"
    ],
    "tags": [
      "Livestock",
      "AgriTech",
      "Veterinary",
      "IoT"
    ],
    "targetAudience": "Dairy farmers, herd managers, and veterinary consultants",
    "motivation": "Missing a dairy cow's 12-hour estrus window costs farmers $250+ in lost milk production and delayed reproduction cycles.",
    "objectives": [
      "Process 3-axis ear-tag accelerometer data to measure rumination time and restlessness activity.",
      "Identify spikes in movement indicating estrus (heat) cycles with optimal insemination timing windows.",
      "Detect drops in rumination time signaling early sub-clinical illness."
    ],
    "functionalRequirements": [
      "Herd overview dashboard highlighting cows currently in optimal breeding heat.",
      "Individual cow timeline tracking rumination hours, feeding time, and body temperature.",
      "Push notification alerting farm manager to inseminate specific cow numbers within a 6-hour window."
    ],
    "constraints": "False positive estrus rate < 5% to avoid wasted veterinary insemination visits.",
    "expectedOutcome": "Dairy herd management application showing live sensor telemetry, heat alerts, and health warnings.",
    "acceptanceCriteria": [
      "Detects simulated activity spike corresponding to estrus and flags optimal insemination window."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Behavioral Anomaly Detection",
        "weight": 45,
        "description": "Accurate detection of estrus activity spikes and illness lethargy."
      },
      {
        "criterion": "Breeding Window Timing",
        "weight": 30,
        "description": "Clear countdown indicating optimal insemination window."
      },
      {
        "criterion": "Herd Management Usability",
        "weight": 25,
        "description": "Quick multi-cow search and veterinary record export."
      }
    ],
    "recommendedTechnologies": [
      "React",
      "Node.js",
      "Recharts",
      "Tailwind CSS",
      "Zustand"
    ],
    "estimatedScope": "36 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_agri_10",
    "code": "AGRI-10",
    "title": "Post-Harvest Cold Storage Capacity Exchange for Smallholder Farmers",
    "summary": "A shared-economy marketplace enabling smallholder farmers to book micro-cold storage lockers to prevent perishable crop rot.",
    "description": "A shared-economy marketplace enabling smallholder farmers to book micro-cold storage lockers to prevent perishable crop rot.\n\nProblem Context & Motivation:\nFarmers are forced to sell fresh produce at fire-sale prices on harvest day because they lack access to affordable cold storage.\n\nObjectives:\n- Map available cold room locker capacity and temperature zones across regional warehouses.\n- Allow farmers to reserve crate-level cold storage on flexible daily rates.\n- Monitor produce storage duration and alert farmers when produce reaches optimal market price.\n\nFunctional Requirements:\n- Interactive map showing regional cold storage facilities with available crate capacity.\n- Reservation workflow with QR code check-in and check-out receipts.\n- Market price ticker notifying farmers when nearby wholesale market prices rise.\n\nConstraints:\nSupports low-literacy booking flows with minimal text inputs and visual crate counters.\n\nExpected Deliverables:\nCold storage booking marketplace connecting farmers with nearby temperature-controlled locker space.",
    "domain": "Agriculture and Sustainability",
    "category": "Agriculture and Sustainability",
    "difficulty": "medium",
    "requiredSkills": [
      "Marketplace Architecture",
      "Booking Systems",
      "Geolocation",
      "React",
      "Node.js"
    ],
    "tags": [
      "Food Waste",
      "AgriTech",
      "Marketplace",
      "Logistics"
    ],
    "targetAudience": "Fruit and vegetable farmers and solar cold-storage warehouse operators",
    "motivation": "Farmers are forced to sell fresh produce at fire-sale prices on harvest day because they lack access to affordable cold storage.",
    "objectives": [
      "Map available cold room locker capacity and temperature zones across regional warehouses.",
      "Allow farmers to reserve crate-level cold storage on flexible daily rates.",
      "Monitor produce storage duration and alert farmers when produce reaches optimal market price."
    ],
    "functionalRequirements": [
      "Interactive map showing regional cold storage facilities with available crate capacity.",
      "Reservation workflow with QR code check-in and check-out receipts.",
      "Market price ticker notifying farmers when nearby wholesale market prices rise."
    ],
    "constraints": "Supports low-literacy booking flows with minimal text inputs and visual crate counters.",
    "expectedOutcome": "Cold storage booking marketplace connecting farmers with nearby temperature-controlled locker space.",
    "acceptanceCriteria": [
      "Searches available cold storage within 20km, books 10 crates, and generates check-in pass."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Marketplace & Reservation Logic",
        "weight": 40,
        "description": "Inventory allocation across facilities and time slots."
      },
      {
        "criterion": "Market Price Integration",
        "weight": 35,
        "description": "Helping farmers time their sales to maximize profit."
      },
      {
        "criterion": "Accessibility for Smallholders",
        "weight": 25,
        "description": "Frictionless mobile booking and digital receipt passes."
      }
    ],
    "recommendedTechnologies": [
      "React",
      "Node.js",
      "Express",
      "Leaflet",
      "Tailwind CSS"
    ],
    "estimatedScope": "36 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_iot_01",
    "code": "IOT-01",
    "title": "Smart Traffic Signal Dynamic Timing Optimizer Using Optical Flow",
    "summary": "An adaptive intersection traffic controller adjusting green-light duration in real time based on optical flow camera queues to reduce urban congestion.",
    "description": "An adaptive intersection traffic controller adjusting green-light duration in real time based on optical flow camera queues to reduce urban congestion.\n\nProblem Context & Motivation:\nFixed-timer traffic lights waste millions of gallons of fuel annually making drivers wait at empty red lights while cross-traffic is backed up.\n\nObjectives:\n- Estimate vehicle queue lengths and flow rates across 4-way intersections from camera feeds.\n- Dynamically compute green light cycle allocations to minimize overall intersection delay.\n- Prioritize approaching emergency ambulances and transit buses with priority green phases.\n\nFunctional Requirements:\n- Intersection simulation visualizer showing 4-way traffic and signal states.\n- Dynamic green-light optimization algorithm responding to variable vehicle influx.\n- Emergency vehicle preemption toggle showing immediate clear-path signal override.\n\nConstraints:\nMinimum pedestrian crosswalk safety clearance times strictly guaranteed.\n\nExpected Deliverables:\nInteractive intersection simulator demonstrating dynamic signal timing reducing queue delays by > 30%.",
    "domain": "Smart Cities and IoT",
    "category": "Smart Cities and IoT",
    "difficulty": "hard",
    "requiredSkills": [
      "Computer Vision",
      "Traffic Engineering",
      "Optical Flow",
      "FastAPI",
      "React"
    ],
    "tags": [
      "Smart Cities",
      "Traffic",
      "Computer Vision",
      "IoT"
    ],
    "targetAudience": "Municipal transit authorities and smart city infrastructure engineers",
    "motivation": "Fixed-timer traffic lights waste millions of gallons of fuel annually making drivers wait at empty red lights while cross-traffic is backed up.",
    "objectives": [
      "Estimate vehicle queue lengths and flow rates across 4-way intersections from camera feeds.",
      "Dynamically compute green light cycle allocations to minimize overall intersection delay.",
      "Prioritize approaching emergency ambulances and transit buses with priority green phases."
    ],
    "functionalRequirements": [
      "Intersection simulation visualizer showing 4-way traffic and signal states.",
      "Dynamic green-light optimization algorithm responding to variable vehicle influx.",
      "Emergency vehicle preemption toggle showing immediate clear-path signal override."
    ],
    "constraints": "Minimum pedestrian crosswalk safety clearance times strictly guaranteed.",
    "expectedOutcome": "Interactive intersection simulator demonstrating dynamic signal timing reducing queue delays by > 30%.",
    "acceptanceCriteria": [
      "Dynamically extends green light for heavy lane and immediately overrides for emergency vehicle."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Optimization Algorithm Efficiency",
        "weight": 45,
        "description": "Reduction in vehicle delay without starving minor approaches."
      },
      {
        "criterion": "Safety & Emergency Preemption",
        "weight": 35,
        "description": "Fail-safe pedestrian timing and zero-delay emergency corridor overrides."
      },
      {
        "criterion": "Simulation Visual Polish",
        "weight": 20,
        "description": "Clear 4-way visual representation of vehicle queues and light phases."
      }
    ],
    "recommendedTechnologies": [
      "FastAPI",
      "OpenCV / Canvas Simulation",
      "React",
      "Tailwind CSS"
    ],
    "estimatedScope": "48 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_iot_02",
    "code": "IOT-02",
    "title": "LoRaWAN Air Quality & Industrial Emission Monitoring Grid",
    "summary": "A municipal environmental dashboard collecting particulate matter (PM2.5, PM10) and VOC telemetry from low-power LoRaWAN sensor nodes.",
    "description": "A municipal environmental dashboard collecting particulate matter (PM2.5, PM10) and VOC telemetry from low-power LoRaWAN sensor nodes.\n\nProblem Context & Motivation:\nIndustrial pollution disproportionately impacts low-income urban neighborhoods, but sparse government monitoring stations fail to catch localized emission violations.\n\nObjectives:\n- Ingest high-density sensor telemetry (PM2.5, NO2, SO2, temperature, humidity).\n- Interpolate air quality index (AQI) values across city neighborhoods using inverse distance weighting.\n- Identify unpermitted nighttime industrial emission spikes and generate violation reports.\n\nFunctional Requirements:\n- City map rendering real-time color-coded AQI heatmaps.\n- Anomaly detection algorithm flagging sudden localized pollution spikes.\n- Citizen alert portal notifying residents when outdoor exercise should be avoided.\n\nConstraints:\nHandles 1,000+ sensor pings per minute with under 2-second map refresh.\n\nExpected Deliverables:\nMunicipal environmental console displaying live sensor grids, interpolated heatmaps, and emission alerts.",
    "domain": "Smart Cities and IoT",
    "category": "Smart Cities and IoT",
    "difficulty": "medium",
    "requiredSkills": [
      "IoT Telemetry",
      "LoRaWAN",
      "Geospatial Heatmaps",
      "React",
      "Node.js"
    ],
    "tags": [
      "Environmental",
      "IoT",
      "Air Quality",
      "Smart Cities"
    ],
    "targetAudience": "City environmental protection agencies and public health researchers",
    "motivation": "Industrial pollution disproportionately impacts low-income urban neighborhoods, but sparse government monitoring stations fail to catch localized emission violations.",
    "objectives": [
      "Ingest high-density sensor telemetry (PM2.5, NO2, SO2, temperature, humidity).",
      "Interpolate air quality index (AQI) values across city neighborhoods using inverse distance weighting.",
      "Identify unpermitted nighttime industrial emission spikes and generate violation reports."
    ],
    "functionalRequirements": [
      "City map rendering real-time color-coded AQI heatmaps.",
      "Anomaly detection algorithm flagging sudden localized pollution spikes.",
      "Citizen alert portal notifying residents when outdoor exercise should be avoided."
    ],
    "constraints": "Handles 1,000+ sensor pings per minute with under 2-second map refresh.",
    "expectedOutcome": "Municipal environmental console displaying live sensor grids, interpolated heatmaps, and emission alerts.",
    "acceptanceCriteria": [
      "Interpolates continuous AQI surface from discrete sensors and flags simulated chemical plume."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Geospatial Interpolation Quality",
        "weight": 40,
        "description": "Accurate IDW/Kriging spatial heatmaps."
      },
      {
        "criterion": "Spike Anomaly Detection",
        "weight": 35,
        "description": "Differentiating ambient weather inversions from industrial emission spikes."
      },
      {
        "criterion": "Public Transparency UI",
        "weight": 25,
        "description": "Accessible public health guidance and alert styling."
      }
    ],
    "recommendedTechnologies": [
      "React",
      "Leaflet / Mapbox",
      "Node.js",
      "Express",
      "Tailwind CSS"
    ],
    "estimatedScope": "36 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_iot_03",
    "code": "IOT-03",
    "title": "Municipal Solid Waste Bin Fill-Level Sensor & Route Optimizer",
    "summary": "An ultrasonic bin fill-level telemetry system that generates dynamic daily garbage truck collection routes, eliminating pickups of empty bins.",
    "description": "An ultrasonic bin fill-level telemetry system that generates dynamic daily garbage truck collection routes, eliminating pickups of empty bins.\n\nProblem Context & Motivation:\nGarbage trucks waste fuel and create street traffic driving fixed daily routes to collect bins that are often less than half full.\n\nObjectives:\n- Monitor ultrasonic fill-level sensor telemetry across hundreds of municipal trash bins.\n- Identify bins exceeding 80% fill threshold or containing organic waste past maximum hold time.\n- Solve Vehicle Routing Problem (VRP) to generate fuel-optimal turn-by-turn truck collection routes.\n\nFunctional Requirements:\n- City map plotting all bins with color-coded fill statuses (green, amber, red).\n- One-click 'Generate Route' button calculating optimal multi-stop driver route.\n- Fleet fuel and emissions savings dashboard.\n\nConstraints:\nTruck route must respect vehicle weight capacity limits and street one-way restrictions.\n\nExpected Deliverables:\nSanitation management dashboard that visualizes bin fill levels and produces optimized driver collection routes.",
    "domain": "Smart Cities and IoT",
    "category": "Smart Cities and IoT",
    "difficulty": "medium",
    "requiredSkills": [
      "Route Optimization (VRP)",
      "IoT Sensors",
      "Leaflet",
      "React",
      "Node.js"
    ],
    "tags": [
      "Waste Management",
      "Smart Cities",
      "Routing",
      "Sustainability"
    ],
    "targetAudience": "City sanitation departments and private waste management contractors",
    "motivation": "Garbage trucks waste fuel and create street traffic driving fixed daily routes to collect bins that are often less than half full.",
    "objectives": [
      "Monitor ultrasonic fill-level sensor telemetry across hundreds of municipal trash bins.",
      "Identify bins exceeding 80% fill threshold or containing organic waste past maximum hold time.",
      "Solve Vehicle Routing Problem (VRP) to generate fuel-optimal turn-by-turn truck collection routes."
    ],
    "functionalRequirements": [
      "City map plotting all bins with color-coded fill statuses (green, amber, red).",
      "One-click 'Generate Route' button calculating optimal multi-stop driver route.",
      "Fleet fuel and emissions savings dashboard."
    ],
    "constraints": "Truck route must respect vehicle weight capacity limits and street one-way restrictions.",
    "expectedOutcome": "Sanitation management dashboard that visualizes bin fill levels and produces optimized driver collection routes.",
    "acceptanceCriteria": [
      "Omits bins under 80% capacity and generates shortest collection route for overflowing bins."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Routing Optimization Algorithm",
        "weight": 45,
        "description": "Fuel and distance savings compared to static fixed routes."
      },
      {
        "criterion": "Sensor Telemetry Reliability",
        "weight": 30,
        "description": "Filtering sensor noise and battery level monitoring."
      },
      {
        "criterion": "Driver Turn-by-Turn UX",
        "weight": 25,
        "description": "Clean, navigable route output for sanitation drivers."
      }
    ],
    "recommendedTechnologies": [
      "React",
      "Leaflet",
      "Node.js",
      "OSRM API",
      "Tailwind CSS"
    ],
    "estimatedScope": "36 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_iot_04",
    "code": "IOT-04",
    "title": "Urban Flood Warning & Stormwater Drain Silt Detection Network",
    "summary": "A sewer ultrasonic depth sensor network monitoring underground storm drain water levels to predict street flash floods before they submerge roads.",
    "description": "A sewer ultrasonic depth sensor network monitoring underground storm drain water levels to predict street flash floods before they submerge roads.\n\nProblem Context & Motivation:\nClogged stormwater drains cause sudden urban flash floods during heavy storms, stranding motorists and destroying ground-floor homes.\n\nObjectives:\n- Ingest ultrasonic water level and silt accumulation telemetry from underground manhole sensors.\n- Model stormwater flow rates and identify silt blockages before seasonal monsoon rains.\n- Predict street-level flood inundation 30 minutes in advance to deploy traffic detours.\n\nFunctional Requirements:\n- Subsurface stormwater network map showing pipe diameters, water levels, and silt blockages.\n- Simulated rainfall slider triggering hydrodynamic flow models.\n- Automated road closure recommendation system for emergency services.\n\nConstraints:\nSensor battery life must exceed 3 years in dark underground sewer environments.\n\nExpected Deliverables:\nStormwater operations dashboard displaying underground water levels, clogged drain alerts, and flood maps.",
    "domain": "Smart Cities and IoT",
    "category": "Smart Cities and IoT",
    "difficulty": "hard",
    "requiredSkills": [
      "Hydrodynamic Modeling",
      "IoT Telemetry",
      "GIS",
      "Python",
      "React"
    ],
    "tags": [
      "Flood Prevention",
      "Disaster Resilience",
      "Smart Cities",
      "IoT"
    ],
    "targetAudience": "City emergency management and public works stormwater crews",
    "motivation": "Clogged stormwater drains cause sudden urban flash floods during heavy storms, stranding motorists and destroying ground-floor homes.",
    "objectives": [
      "Ingest ultrasonic water level and silt accumulation telemetry from underground manhole sensors.",
      "Model stormwater flow rates and identify silt blockages before seasonal monsoon rains.",
      "Predict street-level flood inundation 30 minutes in advance to deploy traffic detours."
    ],
    "functionalRequirements": [
      "Subsurface stormwater network map showing pipe diameters, water levels, and silt blockages.",
      "Simulated rainfall slider triggering hydrodynamic flow models.",
      "Automated road closure recommendation system for emergency services."
    ],
    "constraints": "Sensor battery life must exceed 3 years in dark underground sewer environments.",
    "expectedOutcome": "Stormwater operations dashboard displaying underground water levels, clogged drain alerts, and flood maps.",
    "acceptanceCriteria": [
      "Accurately pinpoints clogged drainage pipe and predicts street intersection flooding under heavy rain."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Hydrodynamic Flow Modeling",
        "weight": 45,
        "description": "Physics-based prediction of pipe surcharging and surface overflow."
      },
      {
        "criterion": "Early Warning Timeliness",
        "weight": 35,
        "description": "Lead time provided before water reaches road surface."
      },
      {
        "criterion": "Emergency Action UI",
        "weight": 20,
        "description": "Clear detour planning and public works dispatch."
      }
    ],
    "recommendedTechnologies": [
      "Python",
      "FastAPI",
      "Leaflet",
      "React",
      "Recharts"
    ],
    "estimatedScope": "48 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_iot_05",
    "code": "IOT-05",
    "title": "Micro-Mobility Scooter Parking Geofencing & Safety Compliance Auditor",
    "summary": "A computer vision and GPS geofencing auditor that detects sidewalk clutter and improperly parked e-scooters to enforce municipal parking bylaws.",
    "description": "A computer vision and GPS geofencing auditor that detects sidewalk clutter and improperly parked e-scooters to enforce municipal parking bylaws.\n\nProblem Context & Motivation:\nDockless electric scooters abandoned on sidewalks block wheelchair ramps and create tripping hazards for elderly pedestrians.\n\nObjectives:\n- Enforce centimeter-level designated parking corral geofencing using phone camera visual positioning.\n- Analyze end-of-ride parking photos using computer vision to verify scooters are upright and clear of ramps.\n- Automate fine issuance and parking incentives for compliant riders.\n\nFunctional Requirements:\n- Rider parking verification photo uploader with automated clearance check.\n- City fleet audit map showing scooter density and parking compliance scores.\n- Automated relocation bounty board rewarding gig workers for relocating rogue scooters.\n\nConstraints:\nParking photo verification must execute in under 3 seconds at end of ride.\n\nExpected Deliverables:\nCompliance portal evaluating rider parking photos and mapping city-wide sidewalk clutter hotspots.",
    "domain": "Smart Cities and IoT",
    "category": "Smart Cities and IoT",
    "difficulty": "medium",
    "requiredSkills": [
      "Computer Vision",
      "Geofencing",
      "WebSockets",
      "React",
      "Node.js"
    ],
    "tags": [
      "Micro-Mobility",
      "Smart Cities",
      "Urban Planning",
      "Computer Vision"
    ],
    "targetAudience": "Municipal transit planners and e-scooter fleet operators (Bird, Lime)",
    "motivation": "Dockless electric scooters abandoned on sidewalks block wheelchair ramps and create tripping hazards for elderly pedestrians.",
    "objectives": [
      "Enforce centimeter-level designated parking corral geofencing using phone camera visual positioning.",
      "Analyze end-of-ride parking photos using computer vision to verify scooters are upright and clear of ramps.",
      "Automate fine issuance and parking incentives for compliant riders."
    ],
    "functionalRequirements": [
      "Rider parking verification photo uploader with automated clearance check.",
      "City fleet audit map showing scooter density and parking compliance scores.",
      "Automated relocation bounty board rewarding gig workers for relocating rogue scooters."
    ],
    "constraints": "Parking photo verification must execute in under 3 seconds at end of ride.",
    "expectedOutcome": "Compliance portal evaluating rider parking photos and mapping city-wide sidewalk clutter hotspots.",
    "acceptanceCriteria": [
      "Detects toppled or ramp-blocking scooters in test photos and rejects invalid parking."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Parking Photo Classification",
        "weight": 45,
        "description": "Accuracy in detecting blocked ramps and fallen scooters."
      },
      {
        "criterion": "Geofence Enforcement",
        "weight": 30,
        "description": "Precision in corral boundary validation."
      },
      {
        "criterion": "Operator Compliance Dashboard",
        "weight": 25,
        "description": "Fleet metrics and automated rider reward/penalty logging."
      }
    ],
    "recommendedTechnologies": [
      "React",
      "FastAPI",
      "OpenCV",
      "Leaflet",
      "Tailwind CSS"
    ],
    "estimatedScope": "36 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_iot_06",
    "code": "IOT-06",
    "title": "Smart Building HVAC Occupancy-Driven Energy Optimization Controller",
    "summary": "A commercial building management interface optimizing HVAC chiller and air handling unit (AHU) setpoints based on real-time CO2 and occupancy.",
    "description": "A commercial building management interface optimizing HVAC chiller and air handling unit (AHU) setpoints based on real-time CO2 and occupancy.\n\nProblem Context & Motivation:\nCommercial buildings waste up to 30% of their energy heating and cooling empty conference rooms and vacant office floors.\n\nObjectives:\n- Monitor room-level occupancy via CO2 sensor PPM levels and Wi-Fi connection densities.\n- Dynamically modulate VAV (variable air volume) dampers and temperature setpoints.\n- Balance indoor air quality (IAQ) standards with aggressive kilowatt-hour energy savings.\n\nFunctional Requirements:\n- Building 3D/2D floorplan showing room-by-room temperature, CO2, and occupancy heatmaps.\n- Energy consumption kilowatt-hour meter comparing baseline vs. smart modulated schedule.\n- Air quality safety override boosting fresh air intake whenever CO2 exceeds 1,000 PPM.\n\nConstraints:\nRoom temperature never drifts outside ASHRAE 55 thermal comfort boundaries.\n\nExpected Deliverables:\nInteractive building automation dashboard demonstrating occupancy-driven HVAC modulation and energy savings.",
    "domain": "Smart Cities and IoT",
    "category": "Smart Cities and IoT",
    "difficulty": "hard",
    "requiredSkills": [
      "Thermodynamic Modeling",
      "BACnet / Modbus",
      "Optimization",
      "Python",
      "React"
    ],
    "tags": [
      "Smart Buildings",
      "Energy Efficiency",
      "IoT",
      "CleanTech"
    ],
    "targetAudience": "Corporate facility managers and commercial building automation engineers",
    "motivation": "Commercial buildings waste up to 30% of their energy heating and cooling empty conference rooms and vacant office floors.",
    "objectives": [
      "Monitor room-level occupancy via CO2 sensor PPM levels and Wi-Fi connection densities.",
      "Dynamically modulate VAV (variable air volume) dampers and temperature setpoints.",
      "Balance indoor air quality (IAQ) standards with aggressive kilowatt-hour energy savings."
    ],
    "functionalRequirements": [
      "Building 3D/2D floorplan showing room-by-room temperature, CO2, and occupancy heatmaps.",
      "Energy consumption kilowatt-hour meter comparing baseline vs. smart modulated schedule.",
      "Air quality safety override boosting fresh air intake whenever CO2 exceeds 1,000 PPM."
    ],
    "constraints": "Room temperature never drifts outside ASHRAE 55 thermal comfort boundaries.",
    "expectedOutcome": "Interactive building automation dashboard demonstrating occupancy-driven HVAC modulation and energy savings.",
    "acceptanceCriteria": [
      "Reduces airflow to unoccupied zones while maintaining safe CO2 thresholds in crowded rooms."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Thermodynamic & IAQ Balance",
        "weight": 45,
        "description": "Energy reduction without compromising indoor air quality."
      },
      {
        "criterion": "Floorplan Visualization",
        "weight": 30,
        "description": "Intuitive zonal mapping of thermal and occupancy parameters."
      },
      {
        "criterion": "ASHRAE Standard Compliance",
        "weight": 25,
        "description": "Strict adherence to thermal comfort standards."
      }
    ],
    "recommendedTechnologies": [
      "React",
      "Python",
      "FastAPI",
      "Recharts",
      "Tailwind CSS"
    ],
    "estimatedScope": "48 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_iot_07",
    "code": "IOT-07",
    "title": "Public Transit Real-Time Crowding Forecaster & Multi-Modal Routing",
    "summary": "A commuter trip planner that predicts bus and subway crowding using automated passenger counter (APC) data and proposes less crowded routes.",
    "description": "A commuter trip planner that predicts bus and subway crowding using automated passenger counter (APC) data and proposes less crowded routes.\n\nProblem Context & Motivation:\nCommuters pack into overcrowded lead buses while trailing buses on the same line run half-empty 3 minutes behind.\n\nObjectives:\n- Ingest GTFS Realtime transit vehicle positions and automated passenger counter telemetry.\n- Predict downstream vehicle crowding levels (seats available, standing room, full).\n- Recommend optimal trip plans that trade off slight travel time for guaranteed seating.\n\nFunctional Requirements:\n- Transit map displaying live buses with green/amber/red crowding icons.\n- Trip itinerary planner offering 'Fastest' vs. 'Most Comfortable / Less Crowded' routes.\n- Commuter crowdsourcing button enabling passengers to confirm or update vehicle crowding.\n\nConstraints:\nTrip recalculation executes in < 300ms using GTFS graph schedules.\n\nExpected Deliverables:\nCommuter transit web app showing live vehicle crowding indicators and comfortable journey alternatives.",
    "domain": "Smart Cities and IoT",
    "category": "Smart Cities and IoT",
    "difficulty": "medium",
    "requiredSkills": [
      "GTFS-RT",
      "Time Series",
      "Routing",
      "React",
      "Node.js"
    ],
    "tags": [
      "Public Transit",
      "Smart Cities",
      "Mobility",
      "Crowdsourcing"
    ],
    "targetAudience": "Daily urban commuters, transit dispatchers, and mobility-impaired passengers",
    "motivation": "Commuters pack into overcrowded lead buses while trailing buses on the same line run half-empty 3 minutes behind.",
    "objectives": [
      "Ingest GTFS Realtime transit vehicle positions and automated passenger counter telemetry.",
      "Predict downstream vehicle crowding levels (seats available, standing room, full).",
      "Recommend optimal trip plans that trade off slight travel time for guaranteed seating."
    ],
    "functionalRequirements": [
      "Transit map displaying live buses with green/amber/red crowding icons.",
      "Trip itinerary planner offering 'Fastest' vs. 'Most Comfortable / Less Crowded' routes.",
      "Commuter crowdsourcing button enabling passengers to confirm or update vehicle crowding."
    ],
    "constraints": "Trip recalculation executes in < 300ms using GTFS graph schedules.",
    "expectedOutcome": "Commuter transit web app showing live vehicle crowding indicators and comfortable journey alternatives.",
    "acceptanceCriteria": [
      "Correctly forecasts bus crowding and routes commuter to alternate less crowded service."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Crowding Prediction Model",
        "weight": 40,
        "description": "Historical and real-time passenger turnover forecasting."
      },
      {
        "criterion": "Multi-Modal Trip Options",
        "weight": 35,
        "description": "Sensible trade-offs between speed and passenger comfort."
      },
      {
        "criterion": "Transit Commuter UX",
        "weight": 25,
        "description": "Fast, clear mobile transit itinerary presentation."
      }
    ],
    "recommendedTechnologies": [
      "React",
      "Leaflet",
      "Node.js",
      "Express",
      "Tailwind CSS"
    ],
    "estimatedScope": "36 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_iot_08",
    "code": "IOT-08",
    "title": "Streetlight Energy Saving System with Pedestrian Motion Sensors",
    "summary": "A smart city street lighting management console dimming LED fixtures to 20% baseline and ramping to 100% when pedestrians or vehicles approach.",
    "description": "A smart city street lighting management console dimming LED fixtures to 20% baseline and ramping to 100% when pedestrians or vehicles approach.\n\nProblem Context & Motivation:\nMunicipalities spend up to 40% of their electricity budget illuminating empty streets throughout the night.\n\nObjectives:\n- Control streetlight clusters over wireless mesh network nodes.\n- Dim lights to 20% power during zero-activity periods and ramp up an ahead-of-path 'light envelope' upon motion detection.\n- Calculate aggregate carbon and financial savings across thousands of lampposts.\n\nFunctional Requirements:\n- Interactive street map showing individual lamppost statuses and illumination percentages.\n- Motion simulation tool moving a virtual pedestrian/car to demonstrate adaptive light wave tracking.\n- Bulb outage and hardware failure alert dashboard.\n\nConstraints:\nMotion-to-illumination latency under 200ms to ensure pedestrian safety.\n\nExpected Deliverables:\nSmart lighting console simulating pedestrian travel and demonstrating adaptive light wave propagation.",
    "domain": "Smart Cities and IoT",
    "category": "Smart Cities and IoT",
    "difficulty": "medium",
    "requiredSkills": [
      "Mesh Networks",
      "IoT Telemetry",
      "Energy Analytics",
      "React",
      "Node.js"
    ],
    "tags": [
      "Smart Lighting",
      "Energy Efficiency",
      "Smart Cities",
      "IoT"
    ],
    "targetAudience": "Municipal public works departments and city energy managers",
    "motivation": "Municipalities spend up to 40% of their electricity budget illuminating empty streets throughout the night.",
    "objectives": [
      "Control streetlight clusters over wireless mesh network nodes.",
      "Dim lights to 20% power during zero-activity periods and ramp up an ahead-of-path 'light envelope' upon motion detection.",
      "Calculate aggregate carbon and financial savings across thousands of lampposts."
    ],
    "functionalRequirements": [
      "Interactive street map showing individual lamppost statuses and illumination percentages.",
      "Motion simulation tool moving a virtual pedestrian/car to demonstrate adaptive light wave tracking.",
      "Bulb outage and hardware failure alert dashboard."
    ],
    "constraints": "Motion-to-illumination latency under 200ms to ensure pedestrian safety.",
    "expectedOutcome": "Smart lighting console simulating pedestrian travel and demonstrating adaptive light wave propagation.",
    "acceptanceCriteria": [
      "Ramps illumination of oncoming streetlights in front of moving pedestrian while dimming behind."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Adaptive Lighting Propagation",
        "weight": 45,
        "description": "Smooth light wave envelope ahead of moving targets."
      },
      {
        "criterion": "Energy Accounting",
        "weight": 30,
        "description": "Accurate kWh and cost reduction calculation."
      },
      {
        "criterion": "Municipal Grid Management",
        "weight": 25,
        "description": "Hardware health tracking and outage alerting."
      }
    ],
    "recommendedTechnologies": [
      "React",
      "Canvas / Leaflet",
      "Node.js",
      "Express",
      "Tailwind CSS"
    ],
    "estimatedScope": "36 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_iot_09",
    "code": "IOT-09",
    "title": "Automated EV Charging Station Queue Management & Dynamic Load Balancer",
    "summary": "A smart charging hub coordinator scheduling EV charging slots and balancing electrical grid transformer capacity to prevent peak-demand blowouts.",
    "description": "A smart charging hub coordinator scheduling EV charging slots and balancing electrical grid transformer capacity to prevent peak-demand blowouts.\n\nProblem Context & Motivation:\nSimultaneous fast-charging of dozens of EVs can overload local electrical substations, triggering exorbitant demand penalties or blackouts.\n\nObjectives:\n- Dynamically modulate kilowatt delivery per charging stall based on total building capacity.\n- Allocate power priority based on vehicle departure time, battery state-of-charge, and pricing tiers.\n- Provide drivers with transparent queue reservations and real-time charging progress tracking.\n\nFunctional Requirements:\n- Charging hub overview displaying active stalls, power delivery curves (kW), and queue wait times.\n- Dynamic load shedding algorithm throttling power during peak building energy spikes.\n- Driver mobile view displaying charging speed, cost, and estimated completion time.\n\nConstraints:\nTotal hub power draw never exceeds 150kW grid connection limit.\n\nExpected Deliverables:\nEV charging management dashboard demonstrating dynamic power throttling across 10 stalls during grid peaks.",
    "domain": "Smart Cities and IoT",
    "category": "Smart Cities and IoT",
    "difficulty": "hard",
    "requiredSkills": [
      "Electrical Load Balancing",
      "Queueing Theory",
      "Optimization",
      "React",
      "Node.js"
    ],
    "tags": [
      "Electric Vehicles",
      "Clean Energy",
      "Grid Stability",
      "Smart Cities"
    ],
    "targetAudience": "EV charging hub operators and regional electricity grid managers",
    "motivation": "Simultaneous fast-charging of dozens of EVs can overload local electrical substations, triggering exorbitant demand penalties or blackouts.",
    "objectives": [
      "Dynamically modulate kilowatt delivery per charging stall based on total building capacity.",
      "Allocate power priority based on vehicle departure time, battery state-of-charge, and pricing tiers.",
      "Provide drivers with transparent queue reservations and real-time charging progress tracking."
    ],
    "functionalRequirements": [
      "Charging hub overview displaying active stalls, power delivery curves (kW), and queue wait times.",
      "Dynamic load shedding algorithm throttling power during peak building energy spikes.",
      "Driver mobile view displaying charging speed, cost, and estimated completion time."
    ],
    "constraints": "Total hub power draw never exceeds 150kW grid connection limit.",
    "expectedOutcome": "EV charging management dashboard demonstrating dynamic power throttling across 10 stalls during grid peaks.",
    "acceptanceCriteria": [
      "Automatically throttles vehicle charging rates to keep total power below substation cap."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Load Balancing Algorithm",
        "weight": 45,
        "description": "Fair and efficient power distribution without exceeding transformer caps."
      },
      {
        "criterion": "Driver Priority Queueing",
        "weight": 30,
        "description": "Smart scheduling honoring departure deadlines and urgency."
      },
      {
        "criterion": "Station Operator UI",
        "weight": 25,
        "description": "Clear power gauges and financial revenue tracking."
      }
    ],
    "recommendedTechnologies": [
      "React",
      "TypeScript",
      "Node.js",
      "Recharts",
      "Tailwind CSS"
    ],
    "estimatedScope": "48 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_iot_10",
    "code": "IOT-10",
    "title": "Acoustic Gunshot & Blast Localization Network for Emergency Services",
    "summary": "A multilateration acoustic sensor network computing the precise latitude/longitude of gunshots from microphone arrival time differences (TDoA).",
    "description": "A multilateration acoustic sensor network computing the precise latitude/longitude of gunshots from microphone arrival time differences (TDoA).\n\nProblem Context & Motivation:\nOver 80% of urban gunfire incidents go unreported by citizens, causing delayed emergency medical response to shooting victims.\n\nObjectives:\n- Process acoustic timestamps from 3+ synchronized urban sensor microphones.\n- Solve hyperbolic Time Difference of Arrival (TDoA) equations to triangulate shot origin within 10 meters.\n- Classify acoustic signatures to distinguish gunshots from fireworks and vehicle backfires.\n\nFunctional Requirements:\n- City map plotting microphone sensor nodes and triangulated incident coordinates.\n- Acoustic waveform and spectrogram viewer demonstrating gunshot impulse signature.\n- Automated dispatch ticket generator outputting exact street address and estimated caliber.\n\nConstraints:\nTriangulation calculation completes within 500ms of muzzle blast detection.\n\nExpected Deliverables:\nEmergency dispatch console displaying simulated gunfire localization on map within seconds.",
    "domain": "Smart Cities and IoT",
    "category": "Smart Cities and IoT",
    "difficulty": "hard",
    "requiredSkills": [
      "Time Difference of Arrival (TDoA)",
      "Signal Processing",
      "Multilateration",
      "Python",
      "React"
    ],
    "tags": [
      "Public Safety",
      "Acoustics",
      "Emergency Response",
      "Smart Cities"
    ],
    "targetAudience": "Police dispatchers and municipal emergency operations centers",
    "motivation": "Over 80% of urban gunfire incidents go unreported by citizens, causing delayed emergency medical response to shooting victims.",
    "objectives": [
      "Process acoustic timestamps from 3+ synchronized urban sensor microphones.",
      "Solve hyperbolic Time Difference of Arrival (TDoA) equations to triangulate shot origin within 10 meters.",
      "Classify acoustic signatures to distinguish gunshots from fireworks and vehicle backfires."
    ],
    "functionalRequirements": [
      "City map plotting microphone sensor nodes and triangulated incident coordinates.",
      "Acoustic waveform and spectrogram viewer demonstrating gunshot impulse signature.",
      "Automated dispatch ticket generator outputting exact street address and estimated caliber."
    ],
    "constraints": "Triangulation calculation completes within 500ms of muzzle blast detection.",
    "expectedOutcome": "Emergency dispatch console displaying simulated gunfire localization on map within seconds.",
    "acceptanceCriteria": [
      "Calculates origin coordinates within 10-meter error radius from simulated sensor timestamps."
    ],
    "evaluationCriteria": [
      {
        "criterion": "TDoA Triangulation Accuracy",
        "weight": 45,
        "description": "Mathematical precision of hyperbolic multilateration."
      },
      {
        "criterion": "False Alarm Discrimination",
        "weight": 35,
        "description": "Accurate separation of gunshots from fireworks and construction noise."
      },
      {
        "criterion": "Dispatch Operator Speed",
        "weight": 20,
        "description": "Instant visual pinpoint and address generation for first responders."
      }
    ],
    "recommendedTechnologies": [
      "Python",
      "FastAPI",
      "Leaflet",
      "React",
      "Tailwind CSS"
    ],
    "estimatedScope": "48 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_edu_01",
    "code": "EDU-01",
    "title": "Real-Time Classroom Captioning & Multilingual Transcript Generator",
    "summary": "An accessible lecture hall web service that transcribes professor speech in real-time, displays live captions, and translates into 10+ languages.",
    "description": "An accessible lecture hall web service that transcribes professor speech in real-time, displays live captions, and translates into 10+ languages.\n\nProblem Context & Motivation:\nHearing-impaired students and non-native speakers miss vital technical explanations during fast-paced university STEM lectures.\n\nObjectives:\n- Stream microphone audio and generate synchronized, low-latency live captions.\n- Translate technical academic terminology accurately across target languages.\n- Export searchable, timestamped lecture transcripts with auto-generated concept summaries.\n\nFunctional Requirements:\n- High-contrast, customizable live caption banner (font size, color, background opacity).\n- Student language selector translating captions into personal native language in real-time.\n- Post-lecture searchable transcript viewer with keyword bookmarks.\n\nConstraints:\nCaption display latency under 600ms from spoken word.\n\nExpected Deliverables:\nLecture streaming application with live multi-language captioning and downloadable notes.",
    "domain": "Education and Accessibility",
    "category": "Education and Accessibility",
    "difficulty": "medium",
    "requiredSkills": [
      "Speech Recognition",
      "Machine Translation",
      "WebSockets",
      "React",
      "Node.js"
    ],
    "tags": [
      "EdTech",
      "Accessibility",
      "Captioning",
      "Multilingual"
    ],
    "targetAudience": "Deaf students, international students, and university lecture halls",
    "motivation": "Hearing-impaired students and non-native speakers miss vital technical explanations during fast-paced university STEM lectures.",
    "objectives": [
      "Stream microphone audio and generate synchronized, low-latency live captions.",
      "Translate technical academic terminology accurately across target languages.",
      "Export searchable, timestamped lecture transcripts with auto-generated concept summaries."
    ],
    "functionalRequirements": [
      "High-contrast, customizable live caption banner (font size, color, background opacity).",
      "Student language selector translating captions into personal native language in real-time.",
      "Post-lecture searchable transcript viewer with keyword bookmarks."
    ],
    "constraints": "Caption display latency under 600ms from spoken word.",
    "expectedOutcome": "Lecture streaming application with live multi-language captioning and downloadable notes.",
    "acceptanceCriteria": [
      "Transcribes speech stream with accurate punctuation and displays translated captions."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Caption Latency & Accuracy",
        "weight": 45,
        "description": "Real-time delivery with low word error rate on academic jargon."
      },
      {
        "criterion": "Translation Fidelity",
        "weight": 30,
        "description": "Preservation of technical STEM concepts in translation."
      },
      {
        "criterion": "Accessible Student Controls",
        "weight": 25,
        "description": "Customizable high-contrast display meeting diverse visual needs."
      }
    ],
    "recommendedTechnologies": [
      "Web Speech API / Whisper",
      "React",
      "Node.js",
      "Socket.io",
      "Tailwind CSS"
    ],
    "estimatedScope": "36 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_edu_02",
    "code": "EDU-02",
    "title": "Tactile Graphic & Math Notation Generator for Visually Impaired Students",
    "summary": "An educational translator converting complex LaTeX math formulas and scientific diagrams into Nemeth Braille and 3D printable tactile SVGs.",
    "description": "An educational translator converting complex LaTeX math formulas and scientific diagrams into Nemeth Braille and 3D printable tactile SVGs.\n\nProblem Context & Motivation:\nBlind students are systematically excluded from higher-level mathematics and physics due to lack of accessible notation and tactile diagrams.\n\nObjectives:\n- Parse LaTeX mathematical formulas into standard Nemeth Braille code.\n- Convert scientific 2D plots and geometric figures into raised-line tactile graphics (embosser/SVG format).\n- Provide audio-assisted screen reader navigation through equation sub-trees.\n\nFunctional Requirements:\n- Formula input editor supporting LaTeX math and ASCII math notation.\n- Side-by-side preview showing visual equation and embossed Braille dot patterns.\n- Export button generating 3D printable STL files and embosser SVG paths.\n\nConstraints:\n100% adherence to Nemeth Braille Code for Mathematics standards.\n\nExpected Deliverables:\nWeb translator converting math equations and diagrams into Nemeth Braille and printable tactile assets.",
    "domain": "Education and Accessibility",
    "category": "Education and Accessibility",
    "difficulty": "hard",
    "requiredSkills": [
      "LaTeX",
      "Braille (Nemeth Code)",
      "SVG Generation",
      "React",
      "Python"
    ],
    "tags": [
      "Accessibility",
      "STEM",
      "Braille",
      "EdTech"
    ],
    "targetAudience": "Blind STEM students, accessibility resource centers, and math educators",
    "motivation": "Blind students are systematically excluded from higher-level mathematics and physics due to lack of accessible notation and tactile diagrams.",
    "objectives": [
      "Parse LaTeX mathematical formulas into standard Nemeth Braille code.",
      "Convert scientific 2D plots and geometric figures into raised-line tactile graphics (embosser/SVG format).",
      "Provide audio-assisted screen reader navigation through equation sub-trees."
    ],
    "functionalRequirements": [
      "Formula input editor supporting LaTeX math and ASCII math notation.",
      "Side-by-side preview showing visual equation and embossed Braille dot patterns.",
      "Export button generating 3D printable STL files and embosser SVG paths."
    ],
    "constraints": "100% adherence to Nemeth Braille Code for Mathematics standards.",
    "expectedOutcome": "Web translator converting math equations and diagrams into Nemeth Braille and printable tactile assets.",
    "acceptanceCriteria": [
      "Translates calculus integrals and fractions into correct Nemeth Braille strings and tactile SVGs."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Nemeth Code Fidelity",
        "weight": 45,
        "description": "Strict standards compliance for complex multi-tier equations."
      },
      {
        "criterion": "Tactile Graphic Usability",
        "weight": 35,
        "description": "Legibility of generated raised-line diagrams for touch exploration."
      },
      {
        "criterion": "Educator Conversion Tools",
        "weight": 20,
        "description": "Ease of batch converting textbook chapters."
      }
    ],
    "recommendedTechnologies": [
      "Python",
      "FastAPI",
      "React",
      "KaTeX",
      "Three.js / SVG"
    ],
    "estimatedScope": "48 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_edu_03",
    "code": "EDU-03",
    "title": "Gamified Adaptive Reading Assistant for Dyslexic Learners",
    "summary": "A personalized reading platform applying OpenDyslexic typography, syllable color-coding, and eye-tracking pacing guides to assist children with dyslexia.",
    "description": "A personalized reading platform applying OpenDyslexic typography, syllable color-coding, and eye-tracking pacing guides to assist children with dyslexia.\n\nProblem Context & Motivation:\nTraditional black-and-white dense text triggers visual crowding and letter-reversal stress for children with phonological dyslexia.\n\nObjectives:\n- Format reading passages with customizable OpenDyslexic fonts, line spacing, and syllable segmentations.\n- Provide an interactive 'reading ruler' pacing bar synchronized with synchronized audio read-aloud.\n- Gamify comprehension milestones with positive reinforcement and phonics mini-games.\n\nFunctional Requirements:\n- Interactive reader with customizable visual comfort presets (bionic reading, color overlays, font sizes).\n- Click-to-hear word pronunciation and visual phoneme breakdown.\n- Teacher dashboard tracking reading speed (WPM) and comprehension quiz progress.\n\nConstraints:\nZero negative penalty scoring to protect student confidence.\n\nExpected Deliverables:\nInteractive reading portal for dyslexic learners with customizable visual assists and progress tracking.",
    "domain": "Education and Accessibility",
    "category": "Education and Accessibility",
    "difficulty": "medium",
    "requiredSkills": [
      "Typography",
      "TTS / Speech Synthesis",
      "Gamification",
      "React",
      "TypeScript"
    ],
    "tags": [
      "EdTech",
      "Dyslexia",
      "Accessibility",
      "Literacy"
    ],
    "targetAudience": "Children with dyslexia, reading specialists, and elementary school teachers",
    "motivation": "Traditional black-and-white dense text triggers visual crowding and letter-reversal stress for children with phonological dyslexia.",
    "objectives": [
      "Format reading passages with customizable OpenDyslexic fonts, line spacing, and syllable segmentations.",
      "Provide an interactive 'reading ruler' pacing bar synchronized with synchronized audio read-aloud.",
      "Gamify comprehension milestones with positive reinforcement and phonics mini-games."
    ],
    "functionalRequirements": [
      "Interactive reader with customizable visual comfort presets (bionic reading, color overlays, font sizes).",
      "Click-to-hear word pronunciation and visual phoneme breakdown.",
      "Teacher dashboard tracking reading speed (WPM) and comprehension quiz progress."
    ],
    "constraints": "Zero negative penalty scoring to protect student confidence.",
    "expectedOutcome": "Interactive reading portal for dyslexic learners with customizable visual assists and progress tracking.",
    "acceptanceCriteria": [
      "Applies syllable color-coding, custom letter-spacing, and synchronized text-to-speech tracking."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Dyslexia Design Methodology",
        "weight": 45,
        "description": "Thoughtful implementation of bionic reading and syllable formatting."
      },
      {
        "criterion": "Child-Friendly Gamification",
        "weight": 30,
        "description": "Encouraging, low-stress engagement and phonics games."
      },
      {
        "criterion": "Specialist Progress Reporting",
        "weight": 25,
        "description": "Actionable tracking of reading fluency and phoneme hurdles."
      }
    ],
    "recommendedTechnologies": [
      "React",
      "TypeScript",
      "Web Speech API",
      "Tailwind CSS",
      "Zustand"
    ],
    "estimatedScope": "36 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_edu_04",
    "code": "EDU-04",
    "title": "Peer-Led Distributed Coding Lab with Real-Time Collaborative Debugging",
    "summary": "A browser-based multi-user code sandbox with shared cursors, live console execution, and audio channels for remote student pair programming.",
    "description": "A browser-based multi-user code sandbox with shared cursors, live console execution, and audio channels for remote student pair programming.\n\nProblem Context & Motivation:\nStudents learning to code alone get stuck on trivial syntax errors for hours without immediate mentor pair-debugging.\n\nObjectives:\n- Synchronize code editor buffers across peers with conflict-free collaborative editing.\n- Execute Python/JavaScript safely in browser Web Workers or isolated container sandboxes.\n- Provide integrated voice/video channels and an 'Ask Mentor for Help' hand-raise queue.\n\nFunctional Requirements:\n- Multi-user code editor with colored peer cursors and file tree.\n- Integrated interactive execution terminal displaying code output and error traces.\n- TA dashboard showing active student rooms and waiting help requests.\n\nConstraints:\nCode buffer sync latency < 50ms; safe client-side execution sandbox.\n\nExpected Deliverables:\nCollaborative coding classroom where students pair program and execute code with live shared terminal.",
    "domain": "Education and Accessibility",
    "category": "Education and Accessibility",
    "difficulty": "medium",
    "requiredSkills": [
      "WebSockets",
      "Monaco Editor",
      "Web Workers",
      "WebRTC",
      "React"
    ],
    "tags": [
      "EdTech",
      "Developer Tools",
      "Pair Programming",
      "Collaboration"
    ],
    "targetAudience": "Computer science teaching assistants and student study groups",
    "motivation": "Students learning to code alone get stuck on trivial syntax errors for hours without immediate mentor pair-debugging.",
    "objectives": [
      "Synchronize code editor buffers across peers with conflict-free collaborative editing.",
      "Execute Python/JavaScript safely in browser Web Workers or isolated container sandboxes.",
      "Provide integrated voice/video channels and an 'Ask Mentor for Help' hand-raise queue."
    ],
    "functionalRequirements": [
      "Multi-user code editor with colored peer cursors and file tree.",
      "Integrated interactive execution terminal displaying code output and error traces.",
      "TA dashboard showing active student rooms and waiting help requests."
    ],
    "constraints": "Code buffer sync latency < 50ms; safe client-side execution sandbox.",
    "expectedOutcome": "Collaborative coding classroom where students pair program and execute code with live shared terminal.",
    "acceptanceCriteria": [
      "Syncs typing across multiple users simultaneously and executes code with live terminal output."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Editor Sync Smoothness",
        "weight": 40,
        "description": "Low-latency conflict-free multi-cursor collaboration."
      },
      {
        "criterion": "Execution Sandbox Safety",
        "weight": 35,
        "description": "Secure, non-hanging execution of student code."
      },
      {
        "criterion": "Classroom Mentorship Tools",
        "weight": 25,
        "description": "Help queue, breakout rooms, and mentor jump-in."
      }
    ],
    "recommendedTechnologies": [
      "React",
      "Monaco Editor",
      "Yjs",
      "WebSockets",
      "Tailwind CSS"
    ],
    "estimatedScope": "36 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_edu_05",
    "code": "EDU-05",
    "title": "AI Automated Oral Exam Questioning & Critical Thinking Rubric Grader",
    "summary": "An interactive oral examination proctor that asks dynamic follow-up questions, evaluates student conceptual reasoning, and scores against rubrics.",
    "description": "An interactive oral examination proctor that asks dynamic follow-up questions, evaluates student conceptual reasoning, and scores against rubrics.\n\nProblem Context & Motivation:\nMultiple-choice exams encourage superficial memorization, while one-on-one oral exams do not scale to classes of 300+ students.\n\nObjectives:\n- Conduct adaptive conversational oral exams testing conceptual depth and counter-arguments.\n- Ask targeted probing follow-ups when student answers are vague or memorized.\n- Score verbal responses against structured grading rubrics with audio citation proof.\n\nFunctional Requirements:\n- Voice conversational exam portal that listens to student answers and asks intelligent follow-up questions.\n- Automated grading engine mapping spoken answers to detailed rubric criteria.\n- Professor review console displaying transcript, scores, and flagged knowledge gaps.\n\nConstraints:\nFair and impartial scoring; professor maintains final approval override.\n\nExpected Deliverables:\nOral examination web application that conducts live voice tests and produces rubric-scored reports.",
    "domain": "Education and Accessibility",
    "category": "Education and Accessibility",
    "difficulty": "hard",
    "requiredSkills": [
      "Conversational AI",
      "Speech AI",
      "Rubric Evaluation",
      "FastAPI",
      "React"
    ],
    "tags": [
      "EdTech",
      "Assessment",
      "Oral Exams",
      "AI"
    ],
    "targetAudience": "University professors, certification boards, and medical school examiners",
    "motivation": "Multiple-choice exams encourage superficial memorization, while one-on-one oral exams do not scale to classes of 300+ students.",
    "objectives": [
      "Conduct adaptive conversational oral exams testing conceptual depth and counter-arguments.",
      "Ask targeted probing follow-ups when student answers are vague or memorized.",
      "Score verbal responses against structured grading rubrics with audio citation proof."
    ],
    "functionalRequirements": [
      "Voice conversational exam portal that listens to student answers and asks intelligent follow-up questions.",
      "Automated grading engine mapping spoken answers to detailed rubric criteria.",
      "Professor review console displaying transcript, scores, and flagged knowledge gaps."
    ],
    "constraints": "Fair and impartial scoring; professor maintains final approval override.",
    "expectedOutcome": "Oral examination web application that conducts live voice tests and produces rubric-scored reports.",
    "acceptanceCriteria": [
      "Conducts conversational test with appropriate follow-up questions and scores against rubric."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Adaptive Questioning Depth",
        "weight": 45,
        "description": "Quality of follow-up questions challenging student understanding."
      },
      {
        "criterion": "Rubric Alignment & Fairness",
        "weight": 35,
        "description": "Objective scoring backed by verbatim student speech citations."
      },
      {
        "criterion": "Faculty Oversight UI",
        "weight": 20,
        "description": "Ease of reviewing transcripts and adjusting grades."
      }
    ],
    "recommendedTechnologies": [
      "FastAPI",
      "OpenAI / Anthropic API",
      "Web Speech API",
      "React",
      "Tailwind CSS"
    ],
    "estimatedScope": "48 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_web3_01",
    "code": "WEB3-01",
    "title": "Zero-Knowledge Proof Credential Verification for Student Diplomas",
    "summary": "A cryptographic credential verification system allowing graduates to prove degree attainment and GPA thresholds without revealing transcripts.",
    "description": "A cryptographic credential verification system allowing graduates to prove degree attainment and GPA thresholds without revealing transcripts.\n\nProblem Context & Motivation:\nJob applicants must submit full academic transcripts containing private medical leaves and unrelated grades just to prove they graduated.\n\nObjectives:\n- Issue cryptographically signed academic credential hashes to student digital wallets.\n- Generate zk-SNARK proofs demonstrating statements like 'Graduated with GPA >= 3.5' without revealing exact GPA.\n- Provide one-click employer verification portal validating proofs on-chain or via web verifier.\n\nFunctional Requirements:\n- University issuer portal generating verifiable student credential hashes.\n- Student wallet application generating selective-disclosure ZK proofs.\n- Employer verification page verifying zk-SNARK proof validity in < 1 second.\n\nConstraints:\nZero leakage of underlying transcript grades; proof verification under 500ms.\n\nExpected Deliverables:\nEnd-to-end zero-knowledge credential system demonstrating private proof generation and instant verification.",
    "domain": "Blockchain and Web3",
    "category": "Blockchain and Web3",
    "difficulty": "hard",
    "requiredSkills": [
      "Zero-Knowledge Proofs",
      "Circom / SnarkJS",
      "Web3",
      "React",
      "TypeScript"
    ],
    "tags": [
      "Web3",
      "Zero-Knowledge",
      "Identity",
      "Privacy"
    ],
    "targetAudience": "University registrars, job applicants, and employer background checkers",
    "motivation": "Job applicants must submit full academic transcripts containing private medical leaves and unrelated grades just to prove they graduated.",
    "objectives": [
      "Issue cryptographically signed academic credential hashes to student digital wallets.",
      "Generate zk-SNARK proofs demonstrating statements like 'Graduated with GPA >= 3.5' without revealing exact GPA.",
      "Provide one-click employer verification portal validating proofs on-chain or via web verifier."
    ],
    "functionalRequirements": [
      "University issuer portal generating verifiable student credential hashes.",
      "Student wallet application generating selective-disclosure ZK proofs.",
      "Employer verification page verifying zk-SNARK proof validity in < 1 second."
    ],
    "constraints": "Zero leakage of underlying transcript grades; proof verification under 500ms.",
    "expectedOutcome": "End-to-end zero-knowledge credential system demonstrating private proof generation and instant verification.",
    "acceptanceCriteria": [
      "Generates valid zk-SNARK proof for qualifying GPA and mathematically rejects non-qualifying credential."
    ],
    "evaluationCriteria": [
      {
        "criterion": "ZK Circuit Correctness",
        "weight": 45,
        "description": "Soundness of Circom/zk-SNARK constraint equations."
      },
      {
        "criterion": "Privacy Preservation",
        "weight": 35,
        "description": "Mathematical proof of zero underlying data leakage."
      },
      {
        "criterion": "Verification Portal UX",
        "weight": 20,
        "description": "Simplicity of verification for non-technical employers."
      }
    ],
    "recommendedTechnologies": [
      "Circom",
      "SnarkJS",
      "React",
      "TypeScript",
      "Tailwind CSS"
    ],
    "estimatedScope": "48 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_web3_02",
    "code": "WEB3-02",
    "title": "Decentralized Renewable Energy P2P Microgrid Trading Protocol",
    "summary": "A peer-to-peer neighborhood energy trading market where households with rooftop solar panels sell excess kilowatt-hours to neighbors.",
    "description": "A peer-to-peer neighborhood energy trading market where households with rooftop solar panels sell excess kilowatt-hours to neighbors.\n\nProblem Context & Motivation:\nUtilities pay homeowners meager feed-in tariffs for excess solar while charging neighbors full retail electricity rates.\n\nObjectives:\n- Connect smart energy meters to an automated double-auction order book.\n- Match local solar energy generation with neighbor consumption in real time.\n- Settle micropayments automatically via decentralized escrow smart contracts.\n\nFunctional Requirements:\n- Neighborhood microgrid simulation map showing real-time solar generation and household demand.\n- Double-auction matching engine clearing energy prices every 15 minutes.\n- Household billing dashboard showing earnings from exported clean energy.\n\nConstraints:\nOrder matching latency under 1 second; zero energy over-allocation.\n\nExpected Deliverables:\nInteractive neighborhood microgrid trading simulation with live market clearing and energy ledger.",
    "domain": "Blockchain and Web3",
    "category": "Blockchain and Web3",
    "difficulty": "hard",
    "requiredSkills": [
      "Smart Contracts",
      "IoT Smart Meters",
      "Market Auctions",
      "React",
      "Node.js"
    ],
    "tags": [
      "Clean Energy",
      "Web3",
      "Microgrid",
      "P2P"
    ],
    "targetAudience": "Solar-equipped homeowners, electric vehicle owners, and microgrid utilities",
    "motivation": "Utilities pay homeowners meager feed-in tariffs for excess solar while charging neighbors full retail electricity rates.",
    "objectives": [
      "Connect smart energy meters to an automated double-auction order book.",
      "Match local solar energy generation with neighbor consumption in real time.",
      "Settle micropayments automatically via decentralized escrow smart contracts."
    ],
    "functionalRequirements": [
      "Neighborhood microgrid simulation map showing real-time solar generation and household demand.",
      "Double-auction matching engine clearing energy prices every 15 minutes.",
      "Household billing dashboard showing earnings from exported clean energy."
    ],
    "constraints": "Order matching latency under 1 second; zero energy over-allocation.",
    "expectedOutcome": "Interactive neighborhood microgrid trading simulation with live market clearing and energy ledger.",
    "acceptanceCriteria": [
      "Matches solar producers with consumer households and clears market at equilibrium price."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Auction Mechanism Design",
        "weight": 45,
        "description": "Economic efficiency and fairness of double-auction clearing."
      },
      {
        "criterion": "Grid Physical Feasibility",
        "weight": 30,
        "description": "Realistic modeling of local transformer and wire capacity constraints."
      },
      {
        "criterion": "Homeowner Energy Dashboard",
        "weight": 25,
        "description": "Intuitive financial and energy generation tracking."
      }
    ],
    "recommendedTechnologies": [
      "React",
      "Node.js",
      "Express",
      "Recharts",
      "Tailwind CSS"
    ],
    "estimatedScope": "48 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_web3_03",
    "code": "WEB3-03",
    "title": "Multi-Signature DAO Treasury Governance with Time-Locked Safeguards",
    "summary": "A decentralized organization treasury vault requiring multi-party threshold signatures, spending caps, and emergency time-locked vetos.",
    "description": "A decentralized organization treasury vault requiring multi-party threshold signatures, spending caps, and emergency time-locked vetos.\n\nProblem Context & Motivation:\nMalicious governance takeovers and compromised single admin keys have drained hundreds of millions from Web3 community treasuries.\n\nObjectives:\n- Implement threshold signature requirements (e.g. 3-of-5 core signers) for treasury disbursements.\n- Enforce mandatory 48-hour time-lock delays on transactions exceeding budget thresholds.\n- Allow tokenholders to trigger an emergency veto freeze during active flash-loan attacks.\n\nFunctional Requirements:\n- Proposal creation and voting interface with transparent fund allocation breakdowns.\n- Signer transaction authorization portal with cryptographic message signing.\n- Time-lock countdown queue displaying pending transactions with emergency freeze button.\n\nConstraints:\nNo treasury transfer can execute without meeting signature threshold and time-lock duration.\n\nExpected Deliverables:\nWeb3 governance interface demonstrating proposal creation, multi-sig execution, and time-lock veto.",
    "domain": "Blockchain and Web3",
    "category": "Blockchain and Web3",
    "difficulty": "medium",
    "requiredSkills": [
      "DAO Governance",
      "Multi-Sig",
      "Smart Contracts",
      "React",
      "TypeScript"
    ],
    "tags": [
      "Web3",
      "Governance",
      "Treasury",
      "Security"
    ],
    "targetAudience": "DAO core contributors, Web3 project founders, and institutional treasuries",
    "motivation": "Malicious governance takeovers and compromised single admin keys have drained hundreds of millions from Web3 community treasuries.",
    "objectives": [
      "Implement threshold signature requirements (e.g. 3-of-5 core signers) for treasury disbursements.",
      "Enforce mandatory 48-hour time-lock delays on transactions exceeding budget thresholds.",
      "Allow tokenholders to trigger an emergency veto freeze during active flash-loan attacks."
    ],
    "functionalRequirements": [
      "Proposal creation and voting interface with transparent fund allocation breakdowns.",
      "Signer transaction authorization portal with cryptographic message signing.",
      "Time-lock countdown queue displaying pending transactions with emergency freeze button."
    ],
    "constraints": "No treasury transfer can execute without meeting signature threshold and time-lock duration.",
    "expectedOutcome": "Web3 governance interface demonstrating proposal creation, multi-sig execution, and time-lock veto.",
    "acceptanceCriteria": [
      "Requires 3 distinct signatures before transaction enters time-lock; enforces 48-hour waiting period."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Security & Threshold Logic",
        "weight": 45,
        "description": "Impenetrable multi-sig validation and time-lock enforcement."
      },
      {
        "criterion": "Emergency Governance Safeguards",
        "weight": 35,
        "description": "Tokenholder veto triggers and attack mitigation."
      },
      {
        "criterion": "Treasury Transparency UI",
        "weight": 20,
        "description": "Clear fund tracking and proposal deliberation history."
      }
    ],
    "recommendedTechnologies": [
      "React",
      "TypeScript",
      "Ethers.js / Viem",
      "Tailwind CSS",
      "Zustand"
    ],
    "estimatedScope": "36 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_web3_04",
    "code": "WEB3-04",
    "title": "Cross-Chain Asset Bridge Monitoring & Liquidity Exploit Warning System",
    "summary": "A real-time blockchain monitoring tool that tracks liquidity imbalances and unauthorized mints across cross-chain bridges to detect hacks.",
    "description": "A real-time blockchain monitoring tool that tracks liquidity imbalances and unauthorized mints across cross-chain bridges to detect hacks.\n\nProblem Context & Motivation:\nCross-chain bridges are the most exploited infrastructure in crypto, with billions stolen in signature verification and mint exploits.\n\nObjectives:\n- Monitor vault deposits on origin chains vs. wrapped token mints on destination chains.\n- Detect sudden liquidity drainage or unauthorized unbacked token creation in real time.\n- Trigger automated emergency bridge pause signals to protect user funds.\n\nFunctional Requirements:\n- Cross-chain bridge telemetry dashboard tracking total value locked (TVL) parity.\n- Anomaly detector alerting on transaction volume spikes or contract parameter alterations.\n- Simulation tool demonstrating automated bridge pause upon detecting an exploit transaction.\n\nConstraints:\nAlert latency under 5 seconds from transaction inclusion in block.\n\nExpected Deliverables:\nBridge security console showing live cross-chain TVL balance and automated exploit detection alerts.",
    "domain": "Blockchain and Web3",
    "category": "Blockchain and Web3",
    "difficulty": "hard",
    "requiredSkills": [
      "Blockchain Telemetry",
      "Cross-Chain Bridges",
      "Anomaly Detection",
      "Python",
      "React"
    ],
    "tags": [
      "Web3 Security",
      "DeFi",
      "Bridge Security",
      "Threat Intelligence"
    ],
    "targetAudience": "DeFi protocols, bridge operators, and blockchain security researchers",
    "motivation": "Cross-chain bridges are the most exploited infrastructure in crypto, with billions stolen in signature verification and mint exploits.",
    "objectives": [
      "Monitor vault deposits on origin chains vs. wrapped token mints on destination chains.",
      "Detect sudden liquidity drainage or unauthorized unbacked token creation in real time.",
      "Trigger automated emergency bridge pause signals to protect user funds."
    ],
    "functionalRequirements": [
      "Cross-chain bridge telemetry dashboard tracking total value locked (TVL) parity.",
      "Anomaly detector alerting on transaction volume spikes or contract parameter alterations.",
      "Simulation tool demonstrating automated bridge pause upon detecting an exploit transaction."
    ],
    "constraints": "Alert latency under 5 seconds from transaction inclusion in block.",
    "expectedOutcome": "Bridge security console showing live cross-chain TVL balance and automated exploit detection alerts.",
    "acceptanceCriteria": [
      "Detects unbacked mint simulation across chains and triggers immediate emergency circuit breaker."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Exploit Detection Sensitivity",
        "weight": 45,
        "description": "Catching liquidity disparities and unauthorized mint calls."
      },
      {
        "criterion": "Cross-Chain Parity Tracking",
        "weight": 35,
        "description": "Accurate real-time reconciliation across disparate chains."
      },
      {
        "criterion": "Circuit Breaker Response",
        "weight": 20,
        "description": "Speed and reliability of automated emergency pause."
      }
    ],
    "recommendedTechnologies": [
      "Python / Node.js",
      "FastAPI",
      "React",
      "Tailwind CSS",
      "WebSockets"
    ],
    "estimatedScope": "48 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_web3_05",
    "code": "WEB3-05",
    "title": "Decentralized Identity (DID) Sovereign Data Vault for Citizen Services",
    "summary": "A self-sovereign identity wallet enabling citizens to hold government credentials locally and share verified proofs without central tracking.",
    "description": "A self-sovereign identity wallet enabling citizens to hold government credentials locally and share verified proofs without central tracking.\n\nProblem Context & Motivation:\nCentralized government login portals create massive single-point-of-failure honeypots and enable pervasive surveillance of citizen activities.\n\nObjectives:\n- Implement W3C Decentralized Identifiers (DID) and Verifiable Credentials (VC).\n- Store signed citizen credentials (driver's license, proof of address) in encrypted local storage.\n- Authenticate to municipal public services via zero-knowledge QR code scan without central tracking.\n\nFunctional Requirements:\n- Citizen mobile web wallet holding verifiable digital ID cards.\n- QR code challenge-response authentication for city portal login.\n- Selective disclosure selector allowing citizens to share only age without exposing full birthdate.\n\nConstraints:\nNo central database logs which services the citizen authenticates to.\n\nExpected Deliverables:\nDecentralized identity wallet and city service login portal demonstrating peer-to-peer verification.",
    "domain": "Blockchain and Web3",
    "category": "Blockchain and Web3",
    "difficulty": "medium",
    "requiredSkills": [
      "W3C DIDs",
      "Verifiable Credentials",
      "WebCrypto",
      "React",
      "TypeScript"
    ],
    "tags": [
      "Identity",
      "DID",
      "Verifiable Credentials",
      "Privacy"
    ],
    "targetAudience": "Municipal digital service portals and privacy-conscious citizens",
    "motivation": "Centralized government login portals create massive single-point-of-failure honeypots and enable pervasive surveillance of citizen activities.",
    "objectives": [
      "Implement W3C Decentralized Identifiers (DID) and Verifiable Credentials (VC).",
      "Store signed citizen credentials (driver's license, proof of address) in encrypted local storage.",
      "Authenticate to municipal public services via zero-knowledge QR code scan without central tracking."
    ],
    "functionalRequirements": [
      "Citizen mobile web wallet holding verifiable digital ID cards.",
      "QR code challenge-response authentication for city portal login.",
      "Selective disclosure selector allowing citizens to share only age without exposing full birthdate."
    ],
    "constraints": "No central database logs which services the citizen authenticates to.",
    "expectedOutcome": "Decentralized identity wallet and city service login portal demonstrating peer-to-peer verification.",
    "acceptanceCriteria": [
      "Issues verifiable credential, stores in citizen wallet, and validates proof on municipal portal."
    ],
    "evaluationCriteria": [
      {
        "criterion": "W3C Standards Compliance",
        "weight": 45,
        "description": "Strict adherence to W3C DID and Verifiable Credential specifications."
      },
      {
        "criterion": "Selective Disclosure Privacy",
        "weight": 35,
        "description": "Empowering citizens to disclose only minimum necessary data."
      },
      {
        "criterion": "Citizen Wallet UX",
        "weight": 20,
        "description": "Simple, friendly digital identity card presentation."
      }
    ],
    "recommendedTechnologies": [
      "React",
      "TypeScript",
      "DIDKit / Veramo",
      "Tailwind CSS",
      "IndexedDB"
    ],
    "estimatedScope": "36 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_open_01",
    "code": "OPEN-01",
    "title": "Autonomous Emergency Drone Delivery for First-Aid Defibrillators",
    "summary": "A rapid-dispatch mission planner directing emergency automated external defibrillator (AED) delivery drones to sudden cardiac arrest locations.",
    "description": "A rapid-dispatch mission planner directing emergency automated external defibrillator (AED) delivery drones to sudden cardiac arrest locations.\n\nProblem Context & Motivation:\nSurvival chances decrease by 10% for every minute a cardiac arrest victim waits for a defibrillator, while urban ambulances take 8-12 minutes.\n\nObjectives:\n- Calculate fastest straight-line aerial flight path accounting for no-fly zones and wind vectors.\n- Dispatch nearest autonomous drone equipped with parachute-drop AED kit within 60 seconds of 911 call.\n- Provide bystander visual and audio instructions for safe payload retrieval.\n\nFunctional Requirements:\n- Emergency dispatch console showing drone fleet readiness and battery ranges.\n- Real-time flight path visualizer tracking drone airspeed and estimated arrival countdown.\n- Bystander smartphone companion page showing incoming drone landing zone and CPR guide.\n\nConstraints:\nDrone arrival ETA under 4 minutes within 5km radius of launch station.\n\nExpected Deliverables:\nMission control dispatch console and bystander receiver web app demonstrating rapid AED delivery.",
    "domain": "Open Innovation and Other",
    "category": "Open Innovation and Other",
    "difficulty": "hard",
    "requiredSkills": [
      "Mission Planning",
      "GIS / Routing",
      "Flight Physics",
      "React",
      "Python"
    ],
    "tags": [
      "Drones",
      "Emergency Response",
      "Aviation",
      "Healthcare"
    ],
    "targetAudience": "Emergency medical services (EMS), 911 dispatchers, and drone fleet operators",
    "motivation": "Survival chances decrease by 10% for every minute a cardiac arrest victim waits for a defibrillator, while urban ambulances take 8-12 minutes.",
    "objectives": [
      "Calculate fastest straight-line aerial flight path accounting for no-fly zones and wind vectors.",
      "Dispatch nearest autonomous drone equipped with parachute-drop AED kit within 60 seconds of 911 call.",
      "Provide bystander visual and audio instructions for safe payload retrieval."
    ],
    "functionalRequirements": [
      "Emergency dispatch console showing drone fleet readiness and battery ranges.",
      "Real-time flight path visualizer tracking drone airspeed and estimated arrival countdown.",
      "Bystander smartphone companion page showing incoming drone landing zone and CPR guide."
    ],
    "constraints": "Drone arrival ETA under 4 minutes within 5km radius of launch station.",
    "expectedOutcome": "Mission control dispatch console and bystander receiver web app demonstrating rapid AED delivery.",
    "acceptanceCriteria": [
      "Computes optimal drone flight corridor avoiding simulated no-fly zone and delivers payload within 4 minutes."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Flight Route Optimization",
        "weight": 45,
        "description": "Path planning factoring airspace restrictions and wind resistance."
      },
      {
        "criterion": "Dispatch Speed & Automation",
        "weight": 35,
        "description": "Rapid launch protocol from incident trigger."
      },
      {
        "criterion": "Bystander Interaction UX",
        "weight": 20,
        "description": "Clear safety instructions for bystanders retrieving the defibrillator."
      }
    ],
    "recommendedTechnologies": [
      "Python",
      "FastAPI",
      "Leaflet",
      "React",
      "Tailwind CSS"
    ],
    "estimatedScope": "48 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_open_02",
    "code": "OPEN-02",
    "title": "Citizen Science Satellite Debris Tracking & Collision Avoidance Catalog",
    "summary": "A crowd-sourced space situational awareness platform predicting orbital close approaches between space debris and active satellite constellations.",
    "description": "A crowd-sourced space situational awareness platform predicting orbital close approaches between space debris and active satellite constellations.\n\nProblem Context & Motivation:\nOver 30,000 pieces of trackable space junk threaten low Earth orbit satellites, while commercial collision-warning services are prohibitively expensive.\n\nObjectives:\n- Propagate Two-Line Element (TLE) satellite orbits using SGP4 orbital mechanics algorithms.\n- Detect conjunction events (conjunction close approaches < 5km) within 7-day forecast windows.\n- Render interactive 3D Earth orbit visualizer with searchable debris catalog.\n\nFunctional Requirements:\n- Interactive 3D globe displaying thousands of orbiting satellites and space debris objects.\n- Conjunction search tool highlighting high-risk collision warnings.\n- Citizen observation uploader allowing amateur telescope users to submit optical tracking astrometry.\n\nConstraints:\nPropagates 5,000 orbital objects at 60 FPS in standard WebGL browser.\n\nExpected Deliverables:\n3D space situational awareness globe tracking orbital debris and generating collision warnings.",
    "domain": "Open Innovation and Other",
    "category": "Open Innovation and Other",
    "difficulty": "hard",
    "requiredSkills": [
      "Orbital Mechanics (SGP4)",
      "Three.js / WebGL",
      "TLE Data",
      "Python",
      "React"
    ],
    "tags": [
      "SpaceTech",
      "Orbital Mechanics",
      "Astronomy",
      "Citizen Science"
    ],
    "targetAudience": "Small satellite operators, university space labs, and amateur astronomers",
    "motivation": "Over 30,000 pieces of trackable space junk threaten low Earth orbit satellites, while commercial collision-warning services are prohibitively expensive.",
    "objectives": [
      "Propagate Two-Line Element (TLE) satellite orbits using SGP4 orbital mechanics algorithms.",
      "Detect conjunction events (conjunction close approaches < 5km) within 7-day forecast windows.",
      "Render interactive 3D Earth orbit visualizer with searchable debris catalog."
    ],
    "functionalRequirements": [
      "Interactive 3D globe displaying thousands of orbiting satellites and space debris objects.",
      "Conjunction search tool highlighting high-risk collision warnings.",
      "Citizen observation uploader allowing amateur telescope users to submit optical tracking astrometry."
    ],
    "constraints": "Propagates 5,000 orbital objects at 60 FPS in standard WebGL browser.",
    "expectedOutcome": "3D space situational awareness globe tracking orbital debris and generating collision warnings.",
    "acceptanceCriteria": [
      "Correctly computes close approach distance between simulated satellite and debris object."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Orbital Mechanics Accuracy",
        "weight": 45,
        "description": "Precision of SGP4 orbit propagation against standard TLE data."
      },
      {
        "criterion": "3D WebGL Visualization",
        "weight": 35,
        "description": "Smooth 60 FPS rendering of thousands of orbiting satellites."
      },
      {
        "criterion": "Conjunction Alerting System",
        "weight": 20,
        "description": "Actionable collision probability and avoidance maneuver guidance."
      }
    ],
    "recommendedTechnologies": [
      "Three.js",
      "satellite.js",
      "React",
      "Python / FastAPI",
      "Tailwind CSS"
    ],
    "estimatedScope": "48 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_open_03",
    "code": "OPEN-03",
    "title": "Open Disaster Response Volunteer Skill Match & Supply Depot Dispatcher",
    "summary": "A decentralized coordination tool pairing spontaneous disaster volunteers (chainsaw operators, nurses, ham radio) with urgent field requests.",
    "description": "A decentralized coordination tool pairing spontaneous disaster volunteers (chainsaw operators, nurses, ham radio) with urgent field requests.\n\nProblem Context & Motivation:\nDuring natural disasters, thousands of eager volunteers arrive without coordination, creating traffic gridlock while critical tasks go unstaffed.\n\nObjectives:\n- Catalog volunteer skills, equipment (generators, 4x4 trucks), and availability credentials.\n- Match urgent localized community requests with nearby vetted volunteers using geocoding.\n- Coordinate supply depot drop-offs to prevent surplus blankets while medical supplies run out.\n\nFunctional Requirements:\n- Volunteer quick-onboarding wizard selecting verified skills and physical equipment.\n- Emergency incident command board matching verified volunteers to priority tasks.\n- Supply depot inventory tracker showing real-time surplus vs. deficit needs.\n\nConstraints:\nMobile-first PWA operating over degraded cellular connectivity.\n\nExpected Deliverables:\nDisaster coordination portal matching volunteers to rescue tasks and balancing depot supply inventories.",
    "domain": "Open Innovation and Other",
    "category": "Open Innovation and Other",
    "difficulty": "medium",
    "requiredSkills": [
      "Matching Algorithms",
      "Geospatial",
      "PWA",
      "React",
      "Node.js"
    ],
    "tags": [
      "Disaster Response",
      "Volunteering",
      "Social Good",
      "Coordination"
    ],
    "targetAudience": "Community emergency response teams (CERT) and humanitarian coordinators",
    "motivation": "During natural disasters, thousands of eager volunteers arrive without coordination, creating traffic gridlock while critical tasks go unstaffed.",
    "objectives": [
      "Catalog volunteer skills, equipment (generators, 4x4 trucks), and availability credentials.",
      "Match urgent localized community requests with nearby vetted volunteers using geocoding.",
      "Coordinate supply depot drop-offs to prevent surplus blankets while medical supplies run out."
    ],
    "functionalRequirements": [
      "Volunteer quick-onboarding wizard selecting verified skills and physical equipment.",
      "Emergency incident command board matching verified volunteers to priority tasks.",
      "Supply depot inventory tracker showing real-time surplus vs. deficit needs."
    ],
    "constraints": "Mobile-first PWA operating over degraded cellular connectivity.",
    "expectedOutcome": "Disaster coordination portal matching volunteers to rescue tasks and balancing depot supply inventories.",
    "acceptanceCriteria": [
      "Matches incoming medical emergency task with nearest certified volunteer nurse."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Skill & Proximity Matching",
        "weight": 40,
        "description": "Accurate pairing of emergency needs with qualified volunteers."
      },
      {
        "criterion": "Supply Depot Balance",
        "weight": 35,
        "description": "Preventing bottlenecks and shortages across relief centers."
      },
      {
        "criterion": "Field Mobile Experience",
        "weight": 25,
        "description": "Simple task acceptance and check-in for on-the-ground volunteers."
      }
    ],
    "recommendedTechnologies": [
      "React",
      "Node.js",
      "Express",
      "Leaflet",
      "Tailwind CSS"
    ],
    "estimatedScope": "36 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_open_04",
    "code": "OPEN-04",
    "title": "Collaborative Open Hardware CAD Versioning & Distributed 3D Printing Hub",
    "summary": "A git-like version control and distributed manufacturing network for 3D printable assistive devices (prosthetics, braille tools).",
    "description": "A git-like version control and distributed manufacturing network for 3D printable assistive devices (prosthetics, braille tools).\n\nProblem Context & Motivation:\nMakers lack git-like branching and visual diff tools for 3D hardware files, causing fragmented designs and print failures in low-income clinics.\n\nObjectives:\n- Render interactive 3D STL and STEP models directly in the browser with visual 3D mesh diffing.\n- Track hardware design revisions, BOM parts lists, and assembly instructions.\n- Route print orders to local community makerspaces with calibrated 3D printers.\n\nFunctional Requirements:\n- 3D model viewer with interactive orbit, pan, and cross-section inspection.\n- Visual mesh diff tool highlighting added or removed material between revisions in green/red.\n- Makerspace dispatch queue allowing local printer owners to claim and print approved designs.\n\nConstraints:\nFast browser rendering of STL files up to 50MB; automated slice time estimation.\n\nExpected Deliverables:\nHardware repository platform featuring 3D mesh revision diffing and localized print dispatching.",
    "domain": "Open Innovation and Other",
    "category": "Open Innovation and Other",
    "difficulty": "medium",
    "requiredSkills": [
      "3D File Formats (STL/STEP)",
      "Three.js",
      "Version Control",
      "React",
      "Node.js"
    ],
    "tags": [
      "Open Hardware",
      "3D Printing",
      "Assistive Tech",
      "Version Control"
    ],
    "targetAudience": "Makerspaces, biomedical engineers, and humanitarian prosthetic designers",
    "motivation": "Makers lack git-like branching and visual diff tools for 3D hardware files, causing fragmented designs and print failures in low-income clinics.",
    "objectives": [
      "Render interactive 3D STL and STEP models directly in the browser with visual 3D mesh diffing.",
      "Track hardware design revisions, BOM parts lists, and assembly instructions.",
      "Route print orders to local community makerspaces with calibrated 3D printers."
    ],
    "functionalRequirements": [
      "3D model viewer with interactive orbit, pan, and cross-section inspection.",
      "Visual mesh diff tool highlighting added or removed material between revisions in green/red.",
      "Makerspace dispatch queue allowing local printer owners to claim and print approved designs."
    ],
    "constraints": "Fast browser rendering of STL files up to 50MB; automated slice time estimation.",
    "expectedOutcome": "Hardware repository platform featuring 3D mesh revision diffing and localized print dispatching.",
    "acceptanceCriteria": [
      "Displays 3D STL model in browser, generates visual diff between two revisions, and queues print order."
    ],
    "evaluationCriteria": [
      {
        "criterion": "3D CAD Visualization & Diffing",
        "weight": 45,
        "description": "Quality of Three.js mesh inspection and visual revision comparison."
      },
      {
        "criterion": "Hardware Versioning Workflow",
        "weight": 35,
        "description": "Structured BOM tracking and assembly guide integration."
      },
      {
        "criterion": "Distributed Makerspace Hub",
        "weight": 20,
        "description": "Turnkey print job dispatching to local community printers."
      }
    ],
    "recommendedTechnologies": [
      "Three.js",
      "React",
      "TypeScript",
      "Node.js",
      "Tailwind CSS"
    ],
    "estimatedScope": "36 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  },
  {
    "presetKey": "preset_open_05",
    "code": "OPEN-05",
    "title": "Community Resilient Mesh Network Messaging App for Natural Disasters",
    "summary": "An off-grid peer-to-peer smartphone communication app transmitting encrypted text messages hop-by-hop across Wi-Fi Direct and Bluetooth Low Energy.",
    "description": "An off-grid peer-to-peer smartphone communication app transmitting encrypted text messages hop-by-hop across Wi-Fi Direct and Bluetooth Low Energy.\n\nProblem Context & Motivation:\nWhen power grids and cell towers collapse during earthquakes, neighborhoods become information black holes unable to call for help.\n\nObjectives:\n- Implement multi-hop epidemic or distance-vector mesh routing across ad-hoc peer nodes.\n- Store-and-forward messages across moving devices until reaching destination or internet gateway.\n- Encrypt private messages end-to-end while supporting public emergency broadcast channels.\n\nFunctional Requirements:\n- Simulated multi-node mesh topology visualizer showing packets hopping across intermediate nodes.\n- Peer chat interface supporting direct encrypted messages and public emergency bulletin board.\n- Gateway bridge feature that syncs entire offline message pool when any single node touches internet.\n\nConstraints:\nPacket TTL and deduplication prevents infinite mesh routing loops.\n\nExpected Deliverables:\nInteractive mesh simulation application demonstrating multi-hop message delivery across disconnected nodes.",
    "domain": "Open Innovation and Other",
    "category": "Open Innovation and Other",
    "difficulty": "hard",
    "requiredSkills": [
      "Mesh Routing",
      "Cryptography",
      "P2P Protocols",
      "React",
      "WebSockets"
    ],
    "tags": [
      "Mesh Networks",
      "Offline Communication",
      "Resilience",
      "Emergency"
    ],
    "targetAudience": "Communities vulnerable to earthquakes, floods, and communication blackouts",
    "motivation": "When power grids and cell towers collapse during earthquakes, neighborhoods become information black holes unable to call for help.",
    "objectives": [
      "Implement multi-hop epidemic or distance-vector mesh routing across ad-hoc peer nodes.",
      "Store-and-forward messages across moving devices until reaching destination or internet gateway.",
      "Encrypt private messages end-to-end while supporting public emergency broadcast channels."
    ],
    "functionalRequirements": [
      "Simulated multi-node mesh topology visualizer showing packets hopping across intermediate nodes.",
      "Peer chat interface supporting direct encrypted messages and public emergency bulletin board.",
      "Gateway bridge feature that syncs entire offline message pool when any single node touches internet."
    ],
    "constraints": "Packet TTL and deduplication prevents infinite mesh routing loops.",
    "expectedOutcome": "Interactive mesh simulation application demonstrating multi-hop message delivery across disconnected nodes.",
    "acceptanceCriteria": [
      "Delivers message from Node A to Node D through intermediate hops B and C without direct link."
    ],
    "evaluationCriteria": [
      {
        "criterion": "Mesh Routing Protocol",
        "weight": 45,
        "description": "Sound multi-hop routing, loop prevention, and store-and-forward logic."
      },
      {
        "criterion": "End-to-End Cryptography",
        "weight": 35,
        "description": "Confidentiality of private peer messages on untrusted intermediate hops."
      },
      {
        "criterion": "Mesh Topology Visualization",
        "weight": 20,
        "description": "Clear visual representation of node links and packet flow."
      }
    ],
    "recommendedTechnologies": [
      "React",
      "TypeScript",
      "Canvas / D3.js",
      "WebSockets",
      "Zustand"
    ],
    "estimatedScope": "48 hours",
    "source": "HackHub Curated Library",
    "isPreset": true,
    "isGlobal": true,
    "publicationStatus": "published",
    "approvalStatus": "approved",
    "status": "active",
    "capacity": null,
    "attachments": []
  }
];

module.exports = { curatedProblems };
