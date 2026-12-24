// =============================================
//         HackHub AI — User Model
// =============================================
// This file defines the shape (schema) of a
// User document in MongoDB.
// Every user in HackHub AI — whether Admin,
// Organizer, Judge, or Student — is stored
// using this exact structure in the "users" collection.
//
// Role responsibilities:
//   admin     → Platform manager. Creates Organizer and Judge accounts.
//   organizer → Creates hackathons, assigns judges, manages registrations.
//   judge     → Evaluates submissions. Only accesses assigned hackathons.
//   student   → Registers, submits projects, views results.
// =============================================

// Import mongoose to define the schema and model
const mongoose = require("mongoose");

// ---------------------------------------------
// Define the User Schema
// ---------------------------------------------
// A schema is a blueprint that tells MongoDB:
// - What fields a user document must have
// - What data type each field holds
// - What rules/validations apply to each field
const userSchema = new mongoose.Schema(
  {
    // ------------------------------------------
    // name: Full name of the user
    // ------------------------------------------
    name: {
      type: String,       // Must be text
      required: [true, "Name is required"], // Cannot be empty
      trim: true,         // Removes extra spaces from both ends
                          // e.g., "  John  " becomes "John"
    },

    // ------------------------------------------
    // email: User's email address (used for login)
    // ------------------------------------------
    email: {
      type: String,       // Must be text
      required: [true, "Email is required"], // Cannot be empty
      unique: true,       // No two users can have the same email
      trim: true,         // Removes extra spaces
      lowercase: true,    // Converts to lowercase automatically
                          // e.g., "John@Gmail.COM" → "john@gmail.com"
    },

    // ------------------------------------------
    // password: User's hashed password
    // ------------------------------------------
    // NOTE: We NEVER store the plain text password.
    // Before saving, we hash it using bcryptjs
    // in the authController. What gets stored here
    // is the encrypted version (e.g., "$2a$10$xyz...").
    password: {
      type: String,       // Hashed password is stored as text
      // NOTE: not marked required at schema level because
      // pending_activation accounts (judge invitations) are
      // created WITHOUT a password. The judge sets their
      // password during activation. Controllers enforce
      // password presence for normal registration/login.
    },

    // ------------------------------------------
    // role: Determines what the user can do
    //
    // The 4 roles and how they are assigned:
    //   "student"   → Default. Anyone can register as a student publicly.
    //   "judge"     → Created ONLY by Admin via /api/admin.
    //   "organizer" → Created ONLY by Admin via /api/admin.
    //   "admin"     → Assigned directly in the database (no API).
    //
    // Public registration (/api/auth/register) sets role to "student" only.
    // ------------------------------------------
    role: {
      type: String,
      // enum restricts the value to only these four options.
      // Any other value will cause a Mongoose validation error.
      enum: ["admin", "organizer", "judge", "student"],
      default: "student", // All publicly registered users are students.
                          // Admin must manually assign organizer/judge roles.
    },

    // ------------------------------------------
    // accountStatus: Lifecycle state of the account
    // ------------------------------------------
    // "active"               → Normal, can log in.
    // "pending_activation"   → Created by Organizer, awaiting password setup.
    // "deactivated"          → Disabled by Admin/Organizer.
    //
    // Default "active" ensures all existing users
    // continue working without migration.
    accountStatus: {
      type: String,
      enum: ["active", "pending_activation", "deactivated"],
      default: "active",
    },

    // ------------------------------------------
    // activationToken: Hashed one-time token for
    // account activation (judge invitation flow).
    // Stored as SHA-256 hash — the raw token is
    // only sent via email, never stored.
    // ------------------------------------------
    activationToken: { type: String },

    // ------------------------------------------
    // activationTokenExpires: Expiry timestamp for
    // the activation token. After this time the
    // token is considered invalid.
    // ------------------------------------------
    activationTokenExpires: { type: Date },

    // ------------------------------------------
    // invitationEmailStatus: Delivery status of the
    // activation invitation email ("pending" | "sent" | "failed")
    // ------------------------------------------
    invitationEmailStatus: {
      type: String,
      enum: ["pending", "sent", "failed"],
      default: "pending",
    },

    // ------------------------------------------
    // invitationEmailError: Error message if email delivery failed
    // ------------------------------------------
    invitationEmailError: {
      type: String,
      default: "",
    },

    // ------------------------------------------
    // lastInvitationSentAt: Timestamp of last invitation email attempt
    // ------------------------------------------
    lastInvitationSentAt: {
      type: Date,
    },

    // ------------------------------------------
    // welcomeEmailSent: Tracks whether the one-time welcome
    // email was sent after account creation.
    // ------------------------------------------
    welcomeEmailSent: {
      type: Boolean,
      default: false,
    },

    welcomeEmailSentAt: {
      type: Date,
      default: null,
    },

    // ------------------------------------------
    // invitationEmailMessageId: Provider message identifier
    // ------------------------------------------
    invitationEmailMessageId: {
      type: String,
      default: "",
    },

    // ------------------------------------------
    // invitationEmailProvider: Transport used ("resend" | "sendgrid" | "smtp" | "none")
    // ------------------------------------------
    invitationEmailProvider: {
      type: String,
      default: "",
    },

    // ------------------------------------------
    // skills: List of technical skills the student has
    // Used by AI team formation to create balanced teams
    // Example: ["React", "Node.js", "Python", "MongoDB"]
    // ------------------------------------------
    skills: {
      type: [String], // Array of strings
      default: [],    // Starts as an empty array
    },

    // ------------------------------------------
    // interests: Areas the student is interested in
    // Helps AI match students with compatible teammates
    // Example: ["Machine Learning", "Web Development", "Blockchain"]
    // ------------------------------------------
    interests: {
      type: [String],
      default: [],
    },

    // ------------------------------------------
    // technologyPreferences: Technologies/stacks the
    // student prefers to work with (e.g. "React",
    // "Flutter", "TensorFlow"). Distinct from `skills`
    // (what they already know) — this is what they'd
    // like to use. Used as a baseline profile for AI
    // team formation and problem allocation; individual
    // hackathon registrations may override this with a
    // per-event preference (see models/Registration.js).
    // ------------------------------------------
    technologyPreferences: {
      type: [String],
      default: [],
    },

    // ------------------------------------------
    // preferredDomain: The primary domain the student
    // wants to work in for the hackathon
    // Example: "AI/ML", "Web", "Mobile", "Cybersecurity"
    // ------------------------------------------
    preferredDomain: {
      type: String,
      trim: true,
      default: "",  // Empty string if not provided
    },

    // ------------------------------------------
    // experienceLevel: Student's self-reported
    // level of experience. Used by AI to balance
    // skill levels across teams.
    // ------------------------------------------
    experienceLevel: {
      type: String,
      enum: ["beginner", "intermediate", "advanced"],
      default: "beginner",
    },

    // ------------------------------------------
    // Verified GitHub Identity (Mandatory OAuth)
    // ------------------------------------------
    // githubId / githubUserId: Stable numeric GitHub account ID
    // (e.g. "583231"). Stable primary key for identity,
    // not mutable usernames. Enforced unique for non-empty string values.
    githubId: {
      type: String,
      trim: true,
    },
    githubUserId: {
      type: String,
      trim: true,
    },

    // githubUsername: GitHub login handle (e.g. "octocat")
    githubUsername: {
      type: String,
      trim: true,
      default: "",
    },

    // githubProfileUrl: Canonical profile link
    githubProfileUrl: {
      type: String,
      trim: true,
      default: "",
    },

    // githubAvatarUrl: Profile picture URL from GitHub
    githubAvatarUrl: {
      type: String,
      trim: true,
      default: "",
    },

    // githubVerified: Confirmed ownership via OAuth
    githubVerified: {
      type: Boolean,
      default: false,
    },

    // githubVerifiedAt: Timestamp when OAuth completed
    githubVerifiedAt: {
      type: Date,
    },

    // Encrypted server-side GitHub OAuth repo token (AES-256-GCM, select: false).
    // Used exclusively by authorized submission/worker flows for private repo access.
    githubAccessTokenEncrypted: {
      type: String,
      select: false,
      default: "",
    },
    githubTokenScope: {
      type: String,
      default: "",
    },
    githubTokenUpdatedAt: {
      type: Date,
      default: null,
    },
    githubTokenOwnerId: {
      type: String,
      default: "",
    },
    githubTokenOwnerUsername: {
      type: String,
      default: "",
    },

    // ------------------------------------------
    // Registration Step 3: Developer Profile & Preferences
    // ------------------------------------------
    // knownTechnologies: Standard technologies selected in Step 3
    knownTechnologies: {
      type: [String],
      default: [],
    },

    // customTechnologies: User-entered "Other" custom technologies
    customTechnologies: {
      type: [String],
      default: [],
    },

    // preferredDomains: Multi-select domain preferences
    preferredDomains: {
      type: [String],
      default: [],
    },

    // customDomains: User-entered "Other" custom domain preferences
    customDomains: {
      type: [String],
      default: [],
    },

    // registrationStep: Highest completed registration step (1, 2, or 3)
    registrationStep: {
      type: Number,
      default: 1,
    },

    // registrationCompletedAt: Timestamp when the entire registration finished
    registrationCompletedAt: {
      type: Date,
    },
  },

  // ---------------------------------------------
  // Schema Options: Timestamps
  // ---------------------------------------------
  { timestamps: true }
);

// Enforce database-level uniqueness on verified GitHub IDs.
// Partial filter ensures unverified accounts (organizers, judges, legacy users) without githubId never conflict.
userSchema.index(
  { githubId: 1 },
  {
    unique: true,
    partialFilterExpression: { githubId: { $type: "string" } },
  }
);

userSchema.index(
  { githubUserId: 1 },
  {
    unique: true,
    partialFilterExpression: { githubUserId: { $type: "string" } },
  }
);

// ---------------------------------------------
// Create and Export the Model
// ---------------------------------------------
// mongoose.model("User", userSchema) creates a
// Model named "User" based on our schema.
//
// Mongoose automatically creates a MongoDB
// collection called "users" (lowercase + plural
// of the model name "User").
//
// We export it so controllers can use it to:
//   - Create a new user    → User.create()
//   - Find a user          → User.findOne()
//   - Update a user        → User.findByIdAndUpdate()
//   - Delete a user        → User.findByIdAndDelete()
const User = mongoose.model("User", userSchema);

module.exports = User;
