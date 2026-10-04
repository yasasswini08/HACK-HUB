// =============================================
//      HackHub AI — Role Middleware
// =============================================
// This middleware handles AUTHORIZATION.
// It runs AFTER authMiddleware (protect) and
// checks whether the logged-in user has the
// correct role to access a specific route.
//
// Authentication → "Are you logged in?"        (protect)
// Authorization  → "Do you have permission?"   (authorize)
//
// IMPORTANT: This middleware must ALWAYS be
// used AFTER protect — because it depends on
// req.user being already set by protect.
// =============================================


// =============================================
// authorize — The Role Middleware Function
// =============================================
// authorize() is a function that RETURNS a
// middleware function. This pattern is called
// a "middleware factory" or "higher-order function".
//
// Why do we do this?
// Normal middleware:   router.get("/", protect, getMe)
// With role check:     router.get("/", protect, authorize("judge"), createChallenge)
//
// authorize("judge") is called immediately and
// RETURNS the actual middleware function that
// Express will use. This lets us pass the
// allowed roles as arguments.
//
// ...roles uses the "rest parameter" syntax.
// It collects all arguments into an array.
// Examples:
//   authorize("judge")         → roles = ["judge"]
//   authorize("judge","admin") → roles = ["judge", "admin"]
const authorize = (...roles) => {
  // This is the actual middleware function that
  // Express calls for every request.
  return (req, res, next) => {
    // -------------------------------------------
    // STEP 1: Check if req.user exists
    // -------------------------------------------
    // req.user is set by authMiddleware (protect).
    // If for some reason authorize() is used without
    // protect running first, req.user won't exist.
    // We guard against this edge case here.
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: "Not authorized. Please log in first.",
      });
    }

    // -------------------------------------------
    // STEP 2: Check if the user's role is allowed
    // -------------------------------------------
    // roles.includes(req.user.role) checks whether
    // the logged-in user's role is in the allowed
    // roles list we passed to authorize().
    //
    // Example:
    //   roles = ["judge"]
    //   req.user.role = "student"
    //   "judge".includes("student") → false → 403 Forbidden
    //
    //   roles = ["judge", "admin"]
    //   req.user.role = "admin"
    //   includes("admin") → true → next()
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: `Access denied. Only ${roles.join(" or ")} can perform this action.`,
      });
    }

    // -------------------------------------------
    // STEP 3: Role is allowed — proceed
    // -------------------------------------------
    // next() passes control to the next function
    // in the chain, which is the controller.
    next();
  };
};


// =============================================
// can — Fine-grained permission middleware
// =============================================
// While authorize() checks "is your ROLE one of
// these allowed roles?", can() checks "does your
// role have THIS SPECIFIC PERMISSION?" using the
// central matrix in config/permissions.js.
//
// This is the mechanism that enforces rules like:
//   "Judges must NOT modify organizer qualification
//    rules" (spec section 5)
//   "AI must never break or modify manually created
//    teams" (enforced at the service layer, but the
//    permission gate stops the wrong role from even
//    reaching that code)
//
// Usage:
//   router.patch(
//     "/:id/qualification-rule",
//     protect,
//     can("qualification:configure"),
//     handler
//   );
//
// Note: can() only answers the ROLE-level question.
// Ownership/assignment checks (e.g. "is this the
// organizer who owns this hackathon?") still happen
// in the controller/service because they require a
// database lookup this middleware doesn't have.
const { hasPermission } = require("../config/permissions");

const can = (action) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: "Not authorized. Please log in first.",
      });
    }

    if (!hasPermission(req.user.role, action)) {
      return res.status(403).json({
        success: false,
        message: `Access denied. Your role (${req.user.role}) does not have permission to perform this action.`,
      });
    }

    next();
  };
};

// Export authorize and can so route files can use either,
// depending on whether the check is role-level or
// permission-level.
module.exports = { authorize, can };
