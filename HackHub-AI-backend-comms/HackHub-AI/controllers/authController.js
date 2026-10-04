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
const register = async (req, res, next) => {
  // Step 1: Extract the data sent by the user
  // req.body contains the JSON data from the request.
  // express.json() in server.js makes this possible.
  const { name, email, password, role } = req.body;

  try {
    // Step 2: Validate — check all required fields are present
    if (!name || !email || !password) {
      return res.status(400).json({
        success: false,
        message: "Please provide name, email, and password",
      });
    }

    // Step 3: Check if a user with this email already exists
    // findOne searches the "users" collection for a match
    const existingUser = await User.findOne({ email });

    if (existingUser) {
      return res.status(400).json({
        success: false,
        message: "A user with this email already exists",
      });
    }

    // Step 4: Hash the password before saving to database
    // bcrypt.genSalt(10) creates a "salt" — random data
    // added to the password before hashing to make it unique.
    // 10 is the "salt rounds" — higher = more secure but slower.
    // 10 is a good balance for most applications.
    const salt = await bcrypt.genSalt(10);

    // bcrypt.hash() combines the plain password + salt
    // and produces a secure hash string like:
    // "$2a$10$N9qo8uLOickgx2ZMRZoMye..."
    const hashedPassword = await bcrypt.hash(password, salt);

    // Step 5: Force the role to "student"
    // -----------------------------------------------
    // This is a critical security rule.
    // Public registration is for STUDENTS ONLY.
    //
    // Even if the client sends { role: "judge" } or
    // { role: "organizer" } in the request body,
    // we COMPLETELY IGNORE it and always set "student".
    //
    // Judge accounts  → Admin creates via /api/admin/judges
    // Organizer accounts → Admin creates via /api/admin/organizers
    // -----------------------------------------------
    const userRole = "student"; // Always. No exceptions on public register.

    // Step 6: Create and save the new user in MongoDB
    const user = await User.create({
      name,
      email,
      password: hashedPassword, // Save hashed password, NOT the plain one
      role: userRole,
    });

    // Step 7: Generate a JWT token for the new user
    const token = generateToken(user._id, user.role);

    // Step 8: Send the response back
    // Status 201 = "Created" — a new resource was successfully created
    res.status(201).json({
      success: true,
      message: "User registered successfully",
      token,             // Send token so user is logged in immediately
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
    // req.user.id is set by authMiddleware after
    // verifying the JWT token.
    // .select("-password") fetches all user fields
    // EXCEPT the password — we never send it back.
    const user = await User.findById(req.user.id).select("-password");

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    res.status(200).json({
      success: true,
      user,
    });
  } catch (error) {
    next(error);
  }
};


// =============================================
// @desc    Validate an activation token
// @route   GET /api/auth/activate/:token
// @access  Public
// =============================================
const validateActivationToken = async (req, res, next) => {
  try {
    const hashedToken = crypto
      .createHash("sha256")
      .update(req.params.token)
      .digest("hex");

    const user = await User.findOne({
      activationToken: hashedToken,
      activationTokenExpires: { $gt: Date.now() },
      accountStatus: "pending_activation",
    }).select("name email");

    if (!user) {
      return res.status(400).json({
        success: false,
        message: "This activation link is invalid or has expired.",
      });
    }

    res.status(200).json({
      success: true,
      user: { name: user.name, email: user.email },
    });
  } catch (error) {
    next(error);
  }
};


// =============================================
// @desc    Activate account (set password)
// @route   POST /api/auth/activate/:token
// @access  Public
// =============================================
const activateAccount = async (req, res, next) => {
  try {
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
      .update(req.params.token)
      .digest("hex");

    const user = await User.findOne({
      activationToken: hashedToken,
      activationTokenExpires: { $gt: Date.now() },
      accountStatus: "pending_activation",
    });

    if (!user) {
      return res.status(400).json({
        success: false,
        message: "This activation link is invalid or has expired.",
      });
    }

    // Hash the password
    const salt = await bcrypt.genSalt(10);
    user.password = await bcrypt.hash(password, salt);

    // Activate account and clear token
    user.accountStatus = "active";
    user.activationToken = undefined;
    user.activationTokenExpires = undefined;
    await user.save();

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


// Export all functions so authRoutes.js can use them
module.exports = { register, login, getMe, validateActivationToken, activateAccount };
