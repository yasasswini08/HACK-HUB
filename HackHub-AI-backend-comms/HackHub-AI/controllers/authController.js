// =============================================
//      HackHub AI — Auth Controller
// =============================================
// This file handles all authentication logic:
//   1. register → Create a new user account
//   2. login    → Verify credentials & give token
//   3. getMe    → Return the logged-in user's profile
//
// Controllers receive the request (req), process
// it, talk to the database, and send a response (res).
// =============================================

// User model — to create and find users in MongoDB
const User = require("../models/User");

// bcryptjs — to hash passwords before saving
// and compare passwords during login
const bcrypt = require("bcryptjs");

// jsonwebtoken — to create JWT tokens after login
const jwt = require("jsonwebtoken");

// crypto — to hash activation tokens for secure storage
const crypto = require("crypto");

// githubOAuthService — to verify GitHub OAuth tickets
const { verifyVerificationTicket } = require("../services/githubOAuthService");
const { sendWelcomeEmail } = require("../services/emailService");


// ---------------------------------------------
// HELPER FUNCTION: Generate JWT Token
// ---------------------------------------------
// Instead of repeating the token generation code
// in both register and login, we write it once
// here and reuse it in both places.
//
// payload  → the data we embed inside the token
//            (we store the user's id and role)
// jwt.sign → creates the token using our secret key
// expiresIn → token expires after 7 days
const generateToken = (id, role) => {
  return jwt.sign(
    { id, role },                    // Payload: data stored inside the token
    process.env.JWT_SECRET,          // Secret key from .env
    { expiresIn: "7d" }              // Token expiry: 7 days
  );
};


// =============================================
// @desc    Register a new user
// @route   POST /api/auth/register
// @access  Public — STUDENTS ONLY
// =============================================
// IMPORTANT — Role Assignment Rules:
//   "student"   → Anyone can self-register publicly via this endpoint.
//   "judge"     → Created ONLY by Admin via POST /api/admin/judges.
//   "organizer" → Created ONLY by Admin via POST /api/admin/organizers.
//   "admin"     → Assigned directly in MongoDB (no API endpoint).
//
// This endpoint ALWAYS sets role = "student" regardless of what
// the client sends. There is no way to register as a judge or
// organizer through this public API.
// =============================================
const sanitizeStringList = (arr, maxLen = 60) => {
  if (!Array.isArray(arr)) return [];
  const seen = new Set();
  const result = [];
  for (const item of arr) {
    if (typeof item !== "string") continue;
    const cleaned = item.trim().replace(/[\x00-\x1F\x7F]/g, "");
    if (!cleaned || cleaned.length > maxLen) continue;
    const lower = cleaned.toLowerCase();
    if (!seen.has(lower)) {
      seen.add(lower);
      result.push(cleaned);
    }
  }
  return result;
};

const register = async (req, res, next) => {
  // Step 1: Extract the data sent by the user
  const {
    name,
    email,
    password,
    role,
    githubVerificationTicket,
    knownTechnologies,
    customTechnologies,
    experienceLevel,
    preferredDomains,
    customDomains,
    interests,
    isGettingStarted,
  } = req.body;

  try {
    // Step 2: Validate Step 1 basic registration fields
    if (!name || typeof name !== "string" || name.trim().length < 2) {
      return res.status(400).json({
        success: false,
        message: "Please provide a valid full name (at least 2 characters)",
      });
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!email || typeof email !== "string" || !emailRegex.test(email.trim())) {
      return res.status(400).json({
        success: false,
        message: "Please provide a valid email address",
      });
    }

    if (!password || typeof password !== "string" || password.length < 6) {
      return res.status(400).json({
        success: false,
        message: "Password must be at least 6 characters long",
      });
    }

    // Step 2b: Mandatory GitHub OAuth verification check for students
    if (!githubVerificationTicket) {
      return res.status(400).json({
        success: false,
        message: "Mandatory GitHub account verification is required for registration. Please connect and verify your GitHub account.",
      });
    }

    let verifiedGithub;
    try {
      verifiedGithub = verifyVerificationTicket(githubVerificationTicket);
    } catch (ticketErr) {
      return res.status(400).json({
        success: false,
        message: ticketErr.message || "Invalid or expired GitHub verification ticket. Please reconnect your GitHub account.",
      });
    }

    // Step 3: Check if a user with this email already exists
    const existingUser = await User.findOne({ email: email.trim().toLowerCase() });
    if (existingUser) {
      return res.status(400).json({
        success: false,
        message: "A user with this email already exists",
      });
    }

    // Step 3b: Enforce uniqueness on the verified GitHub identity (checking both githubId & githubUserId)
    const existingGithub = await User.findOne({
      $or: [
        { githubId: String(verifiedGithub.githubId) },
        { githubUserId: String(verifiedGithub.githubId) },
      ],
    });
    if (existingGithub) {
      return res.status(409).json({
        success: false,
        message: `This GitHub account (@${verifiedGithub.githubUsername}) is already linked to another HackHub account. Each GitHub identity can only be linked to a single account.`,
      });
    }

    // Step 3c: Validate Step 3 Developer Profile & Preferences
    const validExpLevels = ["beginner", "intermediate", "advanced"];
    const sanitizedExpLevel = validExpLevels.includes(experienceLevel) ? experienceLevel : "beginner";

    const sanitizedKnown = sanitizeStringList(knownTechnologies);
    const sanitizedCustomTech = sanitizeStringList(customTechnologies);
    const allTechs = [...new Set([...sanitizedKnown, ...sanitizedCustomTech])];

    const gettingStarted = Boolean(isGettingStarted);
    if (!gettingStarted && allTechs.length === 0) {
      return res.status(400).json({
        success: false,
        message: "Please select at least one technology you know, or choose 'I\\'m just getting started'.",
      });
    }

    const sanitizedDomains = sanitizeStringList(preferredDomains);
    const sanitizedCustomDomains = sanitizeStringList(customDomains);
    const allDomains = [...new Set([...sanitizedDomains, ...sanitizedCustomDomains])];
    if (allDomains.length === 0) {
      return res.status(400).json({
        success: false,
        message: "Please select at least one preferred domain.",
      });
    }

    const sanitizedInterests = sanitizeStringList(interests);

    // Step 4: Hash the password before saving to database
    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(password, salt);

    // Step 5: Force role to "student"
    const userRole = "student";

    // Step 6: Create and save the new user in MongoDB with verified GitHub identity & developer preferences
    const user = await User.create({
      name: name.trim(),
      email: email.trim().toLowerCase(),
      password: hashedPassword,
      role: userRole,
      githubId: String(verifiedGithub.githubId),
      githubUserId: String(verifiedGithub.githubId),
      githubUsername: verifiedGithub.githubUsername,
      githubProfileUrl: verifiedGithub.githubProfileUrl || `https://github.com/${verifiedGithub.githubUsername}`,
      githubAvatarUrl: verifiedGithub.githubAvatarUrl || "",
      githubVerified: true,
      githubVerifiedAt: verifiedGithub.verifiedAt ? new Date(verifiedGithub.verifiedAt) : new Date(),
      knownTechnologies: sanitizedKnown,
      customTechnologies: sanitizedCustomTech,
      experienceLevel: sanitizedExpLevel,
      preferredDomains: allDomains,
      customDomains: sanitizedCustomDomains,
      interests: sanitizedInterests,
      skills: allTechs,
      technologyPreferences: allTechs,
      preferredDomain: allDomains[0] || "",
      registrationStep: 3,
      registrationCompletedAt: new Date(),
    });

    // Step 7: Generate a JWT token for the new user
    const token = generateToken(user._id, user.role);

    // Send Welcome Email (Phase 4) - Safe asynchronous delivery, never blocks or fails registration
    sendWelcomeEmail({
      toEmail: user.email,
      name: user.name,
      userId: user._id,
      role: user.role,
    }).catch((emailErr) => {
      console.warn("[authController] Welcome email dispatch note:", emailErr.message);
    });

    // Step 8: Send the response back
    res.status(201).json({
      success: true,
      message: "User registered and GitHub account verified successfully",
      token,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        githubId: user.githubId,
        githubUserId: user.githubUserId,
        githubUsername: user.githubUsername,
        githubProfileUrl: user.githubProfileUrl,
        githubAvatarUrl: user.githubAvatarUrl,
        githubVerified: user.githubVerified,
        githubVerifiedAt: user.githubVerifiedAt,
        knownTechnologies: user.knownTechnologies,
        customTechnologies: user.customTechnologies,
        experienceLevel: user.experienceLevel,
        preferredDomains: user.preferredDomains,
        customDomains: user.customDomains,
        interests: user.interests,
        skills: user.skills,
        technologyPreferences: user.technologyPreferences,
        preferredDomain: user.preferredDomain,
        registrationStep: user.registrationStep,
        registrationCompletedAt: user.registrationCompletedAt,
      },
    });
  } catch (error) {
    if (error.code === 11000 && error.keyPattern && (error.keyPattern.githubId || error.keyPattern.githubUserId)) {
      return res.status(409).json({
        success: false,
        message: "This GitHub identity is already linked to an existing HackHub account.",
      });
    }
    next(error);
  }
};


// =============================================
// @desc    Login an existing user
// @route   POST /api/auth/login
// @access  Public (anyone can attempt login)
// =============================================
const login = async (req, res, next) => {
  // Step 1: Extract email and password from request body
  const { email, password } = req.body;

  try {
    // Step 2: Validate — check fields are present
    if (!email || !password) {
      return res.status(400).json({
        success: false,
        message: "Please provide email and password",
      });
    }

    // Step 3: Find the user by email in the database
    const user = await User.findOne({ email });

    // Step 4: If no user found, return a generic error
    // IMPORTANT: We say "Invalid credentials" — NOT
    // "Email not found". This prevents attackers from
    // knowing which emails are registered in our system.
    if (!user) {
      return res.status(401).json({
        success: false,
        message: "Invalid credentials",
      });
    }

    // Step 4b: Check account status before allowing login.
    // Pending accounts must complete activation first.
    // Deactivated accounts are blocked entirely.
    if (user.accountStatus === "pending_activation") {
      return res.status(403).json({
        success: false,
        message: "Account not yet activated. Please check your email for the activation link.",
      });
    }
    if (user.accountStatus === "deactivated") {
      return res.status(403).json({
        success: false,
        message: "Account has been deactivated. Contact the organizer for assistance.",
      });
    }

    // Step 5: Compare the submitted password with
    // the hashed password stored in the database.
    // bcrypt.compare() hashes the plain password
    // with the same salt and checks if they match.
    // Returns true if they match, false if not.
    const isPasswordMatch = await bcrypt.compare(password, user.password);

    if (!isPasswordMatch) {
      return res.status(401).json({
        success: false,
        message: "Invalid credentials",
      });
    }

    // Step 6: Password is correct — generate a JWT token
    const token = generateToken(user._id, user.role);

    // Step 7: Send success response with token
    // Status 200 = "OK" — request succeeded
    res.status(200).json({
      success: true,
      message: "Login successful",
      token,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
      },
    });
  } catch (error) {
    next(error);
  }
};


// =============================================
// @desc    Get the currently logged-in user
// @route   GET /api/auth/me
// @access  Private (requires valid JWT token)
// =============================================
// This route is protected by authMiddleware.
// By the time this function runs, authMiddleware
// has already verified the JWT token and attached
// the user's data to req.user.
const getMe = async (req, res, next) => {
  try {
    // Reuse authoritative user already loaded from DB by protect() middleware when populated.
    if (req.user && req.user.email && req.user.role) {
      return res.status(200).json({
        success: true,
        user: req.user,
      });
    }

    const userQuery = User.findById(req.user.id || req.user._id).select(
      "-password -activationToken -activationTokenExpires"
    );
    const user =
      typeof userQuery?.lean === "function" ? await userQuery.lean() : await userQuery;

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    res.status(200).json({
      success: true,
      user: { ...user, id: String(user._id || user.id) },
    });
  } catch (error) {
    next(error);
  }
};


// =============================================
// @desc    Validate an activation token
// @route   GET /api/auth/activate/:token
//          GET /api/auth/judge/activate?token=...
// @access  Public
// =============================================
const validateActivationToken = async (req, res, next) => {
  try {
    const rawToken = (req.params.token || req.query.token || req.body?.token || "").trim();

    if (!rawToken) {
      return res.status(400).json({
        success: false,
        message: "Activation token is required. Please check that you opened the complete activation link.",
      });
    }

    const hashedToken = crypto
      .createHash("sha256")
      .update(rawToken)
      .digest("hex");

    const user = await User.findOne({
      activationToken: hashedToken,
      activationTokenExpires: { $gt: Date.now() },
      accountStatus: "pending_activation",
    }).select("name email role");

    if (!user) {
      // Check if the token exists but has expired
      const expiredUser = await User.findOne({
        activationToken: hashedToken,
        activationTokenExpires: { $lte: Date.now() },
      });

      if (expiredUser) {
        return res.status(400).json({
          success: false,
          isExpired: true,
          message: "This activation link has expired (links are valid for 72 hours). Please contact the hackathon organizer to request a new invitation.",
        });
      }

      return res.status(400).json({
        success: false,
        isInvalidOrUsed: true,
        message: "This activation link is invalid or has already been used. If you have already activated your account, please log in with your credentials.",
      });
    }

    res.status(200).json({
      success: true,
      user: { name: user.name, email: user.email, role: user.role },
    });
  } catch (error) {
    next(error);
  }
};


// =============================================
// @desc    Activate account (set password)
// @route   POST /api/auth/activate/:token
//          POST /api/auth/judge/activate
// @access  Public
// =============================================
const activateAccount = async (req, res, next) => {
  try {
    const rawToken = (req.params.token || req.query.token || req.body?.token || "").trim();

    if (!rawToken) {
      return res.status(400).json({
        success: false,
        message: "Activation token is required. Please reopen the link from your email.",
      });
    }

    const { password, confirmPassword } = req.body;

    if (!password || !confirmPassword) {
      return res.status(400).json({
        success: false,
        message: "Please provide password and confirmation.",
      });
    }
    if (password !== confirmPassword) {
      return res.status(400).json({
        success: false,
        message: "Passwords do not match.",
      });
    }
    if (password.length < 6) {
      return res.status(400).json({
        success: false,
        message: "Password must be at least 6 characters.",
      });
    }

    const hashedToken = crypto
      .createHash("sha256")
      .update(rawToken)
      .digest("hex");

    const user = await User.findOne({
      activationToken: hashedToken,
      activationTokenExpires: { $gt: Date.now() },
      accountStatus: "pending_activation",
    });

    if (!user) {
      const expiredUser = await User.findOne({
        activationToken: hashedToken,
        activationTokenExpires: { $lte: Date.now() },
      });

      if (expiredUser) {
        return res.status(400).json({
          success: false,
          isExpired: true,
          message: "This activation link has expired. Please contact the hackathon organizer for a new invitation.",
        });
      }

      return res.status(400).json({
        success: false,
        isInvalidOrUsed: true,
        message: "This activation link is invalid or has already been used. If you have already activated your account, please log in.",
      });
    }

    // Hash the password
    const salt = await bcrypt.genSalt(10);
    user.password = await bcrypt.hash(password, salt);

    // Activate account and clear token (strictly single-use)
    user.accountStatus = "active";
    user.activationToken = undefined;
    user.activationTokenExpires = undefined;
    await user.save();

    // Send Welcome Email (Phase 4) - Safe asynchronous delivery upon Judge account activation
    sendWelcomeEmail({
      toEmail: user.email,
      name: user.name,
      userId: user._id,
      role: user.role,
    }).catch((emailErr) => {
      console.warn("[authController] Welcome email dispatch note for activated judge:", emailErr.message);
    });

    // Auto-login: generate JWT
    const token = generateToken(user._id, user.role);

    res.status(200).json({
      success: true,
      message: "Account activated successfully.",
      token,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
      },
    });
  } catch (error) {
    next(error);
  }
};


// =============================================
// @desc    Update authenticated user profile
// @route   PUT /api/auth/profile
// @access  Private
// =============================================
// Allows students and users to update permitted profile fields
// (name, skills, interests, preferences).
//
// SECURITY:
//   Students cannot silently replace or alter their verified GitHub
//   identity via this endpoint. Any attempt to supply githubId,
//   githubVerified, or githubUsername is rejected.
// =============================================
const updateProfile = async (req, res, next) => {
  try {
    const {
      name,
      skills,
      interests,
      preferredDomain,
      experienceLevel,
      technologyPreferences,
      knownTechnologies,
      customTechnologies,
      preferredDomains,
      customDomains,
      githubId,
      githubUserId,
      githubVerified,
      githubVerifiedAt,
      githubUsername,
      githubAvatarUrl,
      githubProfileUrl,
      role,
      email,
    } = req.body;

    // Detect illegal direct GitHub identity tampering
    if (
      githubId !== undefined ||
      githubUserId !== undefined ||
      githubVerified !== undefined ||
      githubVerifiedAt !== undefined ||
      githubUsername !== undefined
    ) {
      return res.status(403).json({
        success: false,
        message:
          "Direct modification of verified GitHub identity is prohibited. " +
          "To change your verified GitHub account, please submit a GitHub Account Change Request for organizer review.",
      });
    }

    const user = await User.findById(req.user.id);
    if (!user) {
      return res.status(404).json({ success: false, message: "User not found" });
    }

    if (name && typeof name === "string" && name.trim()) {
      user.name = name.trim();
    }
    if (Array.isArray(skills)) {
      user.skills = sanitizeStringList(skills);
    }
    if (Array.isArray(interests)) {
      user.interests = sanitizeStringList(interests);
    }
    if (Array.isArray(technologyPreferences)) {
      user.technologyPreferences = sanitizeStringList(technologyPreferences);
    }
    if (preferredDomain !== undefined && typeof preferredDomain === "string") {
      user.preferredDomain = preferredDomain.trim();
    }
    if (experienceLevel && ["beginner", "intermediate", "advanced"].includes(experienceLevel)) {
      user.experienceLevel = experienceLevel;
    }
    if (Array.isArray(knownTechnologies)) {
      user.knownTechnologies = sanitizeStringList(knownTechnologies);
      const combinedTech = [...new Set([...user.knownTechnologies, ...(user.customTechnologies || [])])];
      user.skills = combinedTech;
      user.technologyPreferences = combinedTech;
    }
    if (Array.isArray(customTechnologies)) {
      user.customTechnologies = sanitizeStringList(customTechnologies);
      const combinedTech = [...new Set([...(user.knownTechnologies || []), ...user.customTechnologies])];
      user.skills = combinedTech;
      user.technologyPreferences = combinedTech;
    }
    if (Array.isArray(preferredDomains)) {
      user.preferredDomains = sanitizeStringList(preferredDomains);
      if (user.preferredDomains.length > 0) {
        user.preferredDomain = user.preferredDomains[0];
      }
    }
    if (Array.isArray(customDomains)) {
      user.customDomains = sanitizeStringList(customDomains);
    }

    await user.save();

    const updatedUser = typeof user.toObject === "function" ? user.toObject() : { ...user };
    delete updatedUser.password;
    delete updatedUser.activationToken;
    delete updatedUser.activationTokenExpires;
    delete updatedUser.githubAccessTokenEncrypted;

    res.status(200).json({
      success: true,
      message: "Profile updated successfully",
      user: { ...updatedUser, id: String(updatedUser._id || updatedUser.id) },
    });
  } catch (error) {
    next(error);
  }
};

// Export all functions so authRoutes.js can use them
module.exports = {
  register,
  login,
  getMe,
  updateProfile,
  validateActivationToken,
  activateAccount,
};
