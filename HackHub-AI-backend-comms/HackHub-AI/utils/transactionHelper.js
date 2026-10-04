// =============================================
//      HackHub AI — Transaction Helper
// =============================================
// Robust wrapper for MongoDB transactions.
// Automatically executes within a MongoDB session/transaction
// when supported (e.g. MongoDB Replica Sets, Atlas), and
// gracefully falls back to non-transactional execution on
// standalone local MongoDB instances where transactions are
// not supported.
// =============================================

const mongoose = require("mongoose");

/**
 * Runs the given async callback inside a MongoDB transaction if available,
 * or directly without a transaction on standalone MongoDB instances.
 *
 * @param {Function} callback - async (session) => Promise<any>
 * @returns {Promise<any>} Result returned by callback
 */
const runInTransaction = async (callback) => {
  let session = null;
  try {
    session = await mongoose.startSession();
  } catch (err) {
    // If sessions cannot be started at all, run directly
    return await callback(null);
  }

  try {
    let result;
    try {
      await session.withTransaction(async () => {
        result = await callback(session);
      });
      return result;
    } catch (txError) {
      const msg = txError?.message || "";
      if (
        msg.includes("Transaction numbers are only allowed") ||
        msg.includes("replica set member or mongos") ||
        msg.includes("transactions are not supported") ||
        msg.includes("StandAlone")
      ) {
        // Standalone MongoDB fallback
        return await callback(null);
      }
      throw txError;
    }
  } finally {
    if (session) {
      await session.endSession();
    }
  }
};

module.exports = { runInTransaction };
