// =============================================
//         HackHub AI — Database Connection
// =============================================
// This file is responsible for connecting our
// Express app to the MongoDB database using
// Mongoose. We call this function once when
// the server starts.
// =============================================

// Import mongoose — the library that lets us
// talk to MongoDB using JavaScript
const mongoose = require("mongoose");

// connectDB is an async function because
// connecting to a database takes time.
// We use async/await to wait for the connection
// before moving forward.
const connectDB = async () => {
  try {
    // mongoose.connect() tries to establish a
    // connection to MongoDB using the URI stored
    // in our .env file.
    // process.env.MONGODB_URI is read from .env
    // by dotenv (configured in server.js).
    const conn = await mongoose.connect(process.env.MONGODB_URI);

    // If connection is successful, log a
    // confirmation message with the host name.
    // conn.connection.host tells us which
    // MongoDB server we connected to.
    console.log(`✅ MongoDB Connected: ${conn.connection.host}`);
  } catch (error) {
    // If connection fails (wrong URI, no internet,
    // MongoDB not running), we log the error
    // and stop the server immediately.
    // There is no point running the server if
    // there is no database connection.
    console.error(`❌ MongoDB Connection Error: ${error.message}`);

    // process.exit(1) stops the Node.js process.
    // 1 means the program exited due to an error.
    // 0 would mean a clean/successful exit.
    process.exit(1);
  }
};

// Export the function so server.js can import
// and call it when the server starts.
module.exports = connectDB;
