import "./env.js";
import app from "./app.js";
import connectDB from "./config/db.js";

const PORT = process.env.PORT || 6000;

// Connect DB first
await connectDB();

// Start server
app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
