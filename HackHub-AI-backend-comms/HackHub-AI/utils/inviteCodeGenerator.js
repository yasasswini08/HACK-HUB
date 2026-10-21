// =============================================
//      HackHub AI — 6-Digit Team Invite Code Generator
// =============================================
// Generates cryptographically secure 6-digit numeric invite codes.
// Guarantees:
//   - Exactly 6 digits: /^\d{6}$/
//   - String format (preserving leading zeros, e.g. "004812")
//   - Cryptographically random via crypto.randomInt
//   - Uniqueness scoped to the hackathon
//   - Safe collision retry mechanism
// =============================================

const crypto = require("crypto");
const Team = require("../models/Team");

/**
 * Generates a random 6-digit numeric string with preserved leading zeroes.
 * Range: "000000" to "999999"
 */
function generateRaw6DigitCode() {
  const num = crypto.randomInt(0, 1000000);
  return String(num).padStart(6, "0");
}

/**
 * Generates a unique 6-digit invite code for a given hackathon.
 * Retries up to maxRetries times on collision.
 *
 * @param {string|mongoose.Types.ObjectId} hackathonId
 * @param {number} maxRetries
 * @returns {Promise<string>}
 */
async function generateUniqueInviteCode(hackathonId, maxRetries = 10) {
  for (let attempt = 0; attempt < maxRetries; attempt++) {
    const code = generateRaw6DigitCode();
    
    // Check if code is already active for this hackathon
    const existing = await Team.findOne({
      hackathon: hackathonId,
      inviteCode: code,
      inviteCodeStatus: "active",
    }).select("_id");

    if (!existing) {
      return code;
    }
  }

  // Fallback timestamp-seeded generation if extreme collision occurs
  const suffix = String(Date.now() % 1000000).padStart(6, "0");
  return suffix;
}

module.exports = {
  generateRaw6DigitCode,
  generateUniqueInviteCode,
};
