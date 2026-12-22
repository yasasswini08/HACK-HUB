// =============================================
//      HackHub AI — Notification Controller
// =============================================
// Notification.create() calls have existed since Phase
// 2 (registration confirmations, payment verification,
// team formation, problem allocation, etc), but until
// now there was no way to actually LIST or READ them -
// this closes that gap for the notification center UI.
// =============================================

const Notification = require("../models/Notification");

// @desc  List the current user's notifications (most recent first)
// @route GET /api/notifications
// @access Private
const list = async (req, res, next) => {
  try {
    const limit = Math.min(Number(req.query.limit) || 30, 100);
    const findQuery = Notification.find({ recipient: req.user._id }).sort({ createdAt: -1 }).limit(limit);
    const listPromise = typeof findQuery.lean === "function" ? findQuery.lean() : findQuery;
    const [notifications, unreadCount] = await Promise.all([
      listPromise,
      Notification.countDocuments({ recipient: req.user._id, read: false }),
    ]);
    res.status(200).json({ success: true, count: notifications.length, unreadCount, notifications });
  } catch (error) {
    next(error);
  }
};

// @desc  Mark one notification as read
// @route PATCH /api/notifications/:id/read
// @access Private - must be the recipient
const markRead = async (req, res, next) => {
  try {
    const notification = await Notification.findById(req.params.id);
    if (!notification) return res.status(404).json({ success: false, message: "Notification not found" });
    if (notification.recipient.toString() !== req.user._id.toString()) {
      return res.status(403).json({ success: false, message: "Not authorized" });
    }
    notification.read = true;
    notification.readAt = new Date();
    await notification.save();
    res.status(200).json({ success: true, notification });
  } catch (error) {
    next(error);
  }
};

// @desc  Mark every notification as read
// @route PATCH /api/notifications/read-all
// @access Private
const markAllRead = async (req, res, next) => {
  try {
    await Notification.updateMany(
      { recipient: req.user._id, read: false },
      { $set: { read: true, readAt: new Date() } }
    );
    res.status(200).json({ success: true, message: "All notifications marked as read." });
  } catch (error) {
    next(error);
  }
};

module.exports = { list, markRead, markAllRead };
