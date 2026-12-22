// =============================================
//      HackHub AI — Auth Middleware
// =============================================
// This middleware protects private routes.
// It runs BEFORE the controller function on
// any route that requires a logged-in user.
//
// What it does:
//   1. Reads the JWT token from the request header
//   2. Verifies the token is valid and not expired
//   3. Extracts the user's id and role from token
//   4. Fetches the full user from MongoDB
//   5. Attaches user to req.user
//   6. Calls next() to proceed to the controller
//
// If any step fails → returns 401 Unauthorized
// =============================================

// jsonwebtoken — to verify the JWT token
const jwt = require("jsonwebtoken");

// User model — to fetch the actual user from DB
const User = require("../models/User");


// =============================================
// protect — The Auth Middleware Function
// =============================================
// In Express, middleware functions receive
// three arguments:
//   req  → the incoming request object
//   res  → the outgoing response object
//   next → a function that passes control
//          to the next middleware or controller
const protect = async (req, res, next) => {
  let token;

  // ---------------------------------------------
  // STEP 1: Check if Authorization header exists
  // and starts with "Bearer"
  // ---------------------------------------------
  // The client must send the token in this format:
  //   Authorization: Bearer eyJhbGciOiJIUzI1NiJ9...
  //
  // req.headers.authorization reads that header value.
  // We check if it exists AND starts with "Bearer "
  // to confirm it's a JWT token, not some other format.
  if (
    req.headers.authorization &&
    req.headers.authorization.startsWith("Bearer ")
  ) {
    // Extract only the token part — remove "Bearer " prefix
    // "Bearer eyJhbGci..." → split by space → ["Bearer", "eyJhbGci..."]
    // [1] gets the second element (the actual token)
    token = req.headers.authorization.split(" ")[1];
  }

  // ---------------------------------------------
  // STEP 2: If no token found, block the request
  // ---------------------------------------------
  if (!token) {
    return res.status(401).json({
      success: false,
      message: "Not authorized. No token provided.",
    });
  }

  try {
    // -------------------------------------------
    // STEP 3: Verify the token
    // -------------------------------------------
    // jwt.verify() does two things:
    //   a) Checks that the token was signed with
    //      our JWT_SECRET (not tampered with)
    //   b) Checks that the token has not expired
    //
    // If valid → returns the decoded payload
    //   { id: "64f...", role: "student", iat: ..., exp: ... }
    //
    // If invalid or expired → throws an error
    //   which is caught by the catch block below
    if (!process.env.JWT_SECRET) {
      return res.status(503).json({
        success: false,
        message: "Server authentication configuration missing.",
      });
    }
    const decoded = jwt.verify(token, process.env.JWT_SECRET, {
      algorithms: ["HS256"],
    });

    // -------------------------------------------
    // STEP 4: Fetch the user from MongoDB
    // -------------------------------------------
    // decoded.id is the user's MongoDB _id that
    // was embedded in the token during login/register.
    //
    // We fetch the full user document to ensure:
    //   - The user still exists in the database
    //     (they may have been deleted after token was issued)
    //   - We have fresh data (name, role, etc.)
    //
    // .select(...) excludes sensitive fields; .lean() avoids Mongoose doc hydration on every protected API request.
    const userQuery = User.findById(decoded.id).select(
      "-password -activationToken -activationTokenExpires"
    );
    const rawUser =
      typeof userQuery?.lean === "function" ? await userQuery.lean() : await userQuery;
    const fetchedUser =
      rawUser && typeof rawUser.toObject === "function" ? rawUser.toObject() : rawUser;

    // -------------------------------------------
    // STEP 5: Check if user still exists
    // -------------------------------------------
    if (!fetchedUser) {
      return res.status(401).json({
        success: false,
        message: "Not authorized. User no longer exists.",
      });
    }

    req.user = {
      ...fetchedUser,
      id: String(fetchedUser._id || fetchedUser.id || decoded.id),
    };

    // -------------------------------------------
    // STEP 5b: Check account status
    // -------------------------------------------
    if (req.user.accountStatus === "deactivated") {
      return res.status(403).json({
        success: false,
        message: "Your account has been deactivated. Please contact an administrator.",
      });
    }
    if (req.user.accountStatus === "pending_activation") {
      return res.status(403).json({
        success: false,
        message: "Your account is pending activation. Please check your email for the activation link to set your password.",
      });
    }

    // -------------------------------------------
    // STEP 6: Call next() to continue
    // -------------------------------------------
    next();

  } catch (error) {
    // If jwt.verify() throws an error, it means:
    //   - Token was tampered with
    //   - Token has expired
    //   - Token is malformed / not a valid JWT
    return res.status(401).json({
      success: false,
      message: "Not authorized. Token is invalid or expired.",
    });
  }
};


// Export protect so routes can use it
module.exports = { protect };
