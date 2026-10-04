// =============================================
//      HackHub AI — Message Model
// =============================================
// One message within a Conversation thread (spec
// section 11: unread counts, timestamps, search).
//
// Read state is tracked per-message (readBy[]) rather
// than per-conversation so unread counts can be exact
// even if a participant joins a long-running thread
// partway through.
//
// Relationships:
//   conversation → ref: Conversation (parent thread)
//   sender       → ref: User
//   readBy[]     → ref: User[]
// =============================================

const mongoose = require("mongoose");

const messageSchema = new mongoose.Schema(
  {
    conversation: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Conversation",
      required: [true, "Conversation is required"],
    },

    sender: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: [true, "Sender is required"],
    },

    body: {
      type: String,
      required: [true, "Message body is required"],
      trim: true,
    },

    attachments: [
      {
        name: { type: String, trim: true },
        url: { type: String, trim: true },
      },
    ],

    readBy: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
      },
    ],
  },

  { timestamps: true }
);

messageSchema.index({ conversation: 1, createdAt: 1 });
// Supports basic text search across a conversation's
// message history (spec: "Search" in the communication
// portal requirements).
messageSchema.index({ body: "text" });

const Message = mongoose.model("Message", messageSchema);

module.exports = Message;
