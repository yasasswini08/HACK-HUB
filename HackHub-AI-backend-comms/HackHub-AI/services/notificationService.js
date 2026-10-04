// =============================================
//      HackHub AI — Notification Service
// =============================================
// Thin helper around the Notification model so
// controllers/services can fire in-app notifications
// (spec section 37) with one line, without duplicating
// the same Notification.create({...}) shape everywhere.
// =============================================

const Notification = require("../models/Notification");

// ---------------------------------------------
// notify — create a single notification. Never throws
// to the caller — a notification failure should not
// break the underlying business action (registration,
// payment verification, etc). Errors are logged only.
// ---------------------------------------------
const notify = async ({ recipient, hackathon = null, type, title, body = "", actionUrl = "" }) => {
  try {
    return await Notification.create({ recipient, hackathon, type, title, body, actionUrl });
  } catch (error) {
    console.error(`[notificationService] Failed to create notification: ${error.message}`);
    return null;
  }
};

// ---------------------------------------------
// notifyMany — same event, multiple recipients (e.g.
// every member of a team).
// ---------------------------------------------
const notifyMany = async (recipients, payload) => {
  return Promise.all(recipients.map((recipient) => notify({ ...payload, recipient })));
};

module.exports = { notify, notifyMany };
