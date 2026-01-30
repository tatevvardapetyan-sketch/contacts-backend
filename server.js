require("dotenv").config();

const express = require("express");
const cors = require("cors");
const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");
const db = require("./db");
const { authenticateToken } = require("./middleware/auth");

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(cors());
app.use(express.json());

// ============== AUTH ROUTES ==============

// Register new user
app.post("/api/auth/register", async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({ error: "Email and password are required" });
    }

    if (password.length < 6) {
      return res.status(400).json({ error: "Password must be at least 6 characters" });
    }

    // Check if user already exists
    const existingUser = db.prepare("SELECT id FROM users WHERE email = ?").get(email);
    if (existingUser) {
      return res.status(409).json({ error: "User with this email already exists" });
    }

    // Hash password and create user
    const passwordHash = await bcrypt.hash(password, 10);
    const result = db.prepare("INSERT INTO users (email, password_hash) VALUES (?, ?)").run(email, passwordHash);

    // Generate token
    const token = jwt.sign({ userId: result.lastInsertRowid, email }, process.env.JWT_SECRET, { expiresIn: "7d" });

    res.status(201).json({
      message: "User registered successfully",
      token,
      user: { id: result.lastInsertRowid, email }
    });
  } catch (error) {
    console.error("Registration error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Login
app.post("/api/auth/login", async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({ error: "Email and password are required" });
    }

    // Find user
    const user = db.prepare("SELECT * FROM users WHERE email = ?").get(email);
    if (!user) {
      return res.status(401).json({ error: "Invalid email or password" });
    }

    // Verify password
    const validPassword = await bcrypt.compare(password, user.password_hash);
    if (!validPassword) {
      return res.status(401).json({ error: "Invalid email or password" });
    }

    // Generate token
    const token = jwt.sign({ userId: user.id, email: user.email }, process.env.JWT_SECRET, { expiresIn: "7d" });

    res.json({
      message: "Login successful",
      token,
      user: { id: user.id, email: user.email }
    });
  } catch (error) {
    console.error("Login error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// ============== USERS ROUTES (Protected) ==============

// Get all users (without password hashes)
app.get("/api/users", authenticateToken, (req, res) => {
  try {
    const users = db.prepare(
      "SELECT id, email, created_at FROM users ORDER BY created_at DESC"
    ).all();

    res.json(users);
  } catch (error) {
    console.error("Get users error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// ============== CONTACTS ROUTES (Protected) ==============

// Get all contacts (all users - for testing/admin)
app.get("/api/contacts/all", authenticateToken, (req, res) => {
  try {
    const contacts = db.prepare(
      "SELECT contacts.*, users.email as user_email FROM contacts JOIN users ON contacts.user_id = users.id ORDER BY contacts.created_at DESC"
    ).all();

    res.json(contacts);
  } catch (error) {
    console.error("Get all contacts error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Get all contacts for logged-in user
app.get("/api/contacts", authenticateToken, (req, res) => {
  try {
    const contacts = db.prepare(
      "SELECT * FROM contacts WHERE user_id = ? ORDER BY created_at DESC"
    ).all(req.user.userId);

    res.json(contacts);
  } catch (error) {
    console.error("Get contacts error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Get single contact
app.get("/api/contacts/:id", authenticateToken, (req, res) => {
  try {
    const contact = db.prepare(
      "SELECT * FROM contacts WHERE id = ? AND user_id = ?"
    ).get(req.params.id, req.user.userId);

    if (!contact) {
      return res.status(404).json({ error: "Contact not found" });
    }

    res.json(contact);
  } catch (error) {
    console.error("Get contact error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Create new contact
app.post("/api/contacts", authenticateToken, (req, res) => {
  try {
    const { name, email, phone, notes } = req.body;

    if (!name) {
      return res.status(400).json({ error: "Name is required" });
    }

    const result = db.prepare(
      "INSERT INTO contacts (user_id, name, email, phone, notes) VALUES (?, ?, ?, ?, ?)"
    ).run(req.user.userId, name, email || null, phone || null, notes || null);

    const newContact = db.prepare("SELECT * FROM contacts WHERE id = ?").get(result.lastInsertRowid);

    res.status(201).json(newContact);
  } catch (error) {
    console.error("Create contact error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Update contact
app.put("/api/contacts/:id", authenticateToken, (req, res) => {
  try {
    const { name, email, phone, notes } = req.body;
    const contactId = req.params.id;

    // Check if contact exists and belongs to user
    const existingContact = db.prepare(
      "SELECT * FROM contacts WHERE id = ? AND user_id = ?"
    ).get(contactId, req.user.userId);

    if (!existingContact) {
      return res.status(404).json({ error: "Contact not found" });
    }

    if (!name) {
      return res.status(400).json({ error: "Name is required" });
    }

    db.prepare(
      "UPDATE contacts SET name = ?, email = ?, phone = ?, notes = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?"
    ).run(name, email || null, phone || null, notes || null, contactId, req.user.userId);

    const updatedContact = db.prepare("SELECT * FROM contacts WHERE id = ?").get(contactId);

    res.json(updatedContact);
  } catch (error) {
    console.error("Update contact error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Delete contact
app.delete("/api/contacts/:id", authenticateToken, (req, res) => {
  try {
    const contactId = req.params.id;

    // Check if contact exists and belongs to user
    const existingContact = db.prepare(
      "SELECT * FROM contacts WHERE id = ? AND user_id = ?"
    ).get(contactId, req.user.userId);

    if (!existingContact) {
      return res.status(404).json({ error: "Contact not found" });
    }

    db.prepare("DELETE FROM contacts WHERE id = ? AND user_id = ?").run(contactId, req.user.userId);

    res.json({ message: "Contact deleted successfully" });
  } catch (error) {
    console.error("Delete contact error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Health check
app.get("/api/health", (req, res) => {
  res.json({ status: "OK", timestamp: new Date().toISOString() });
});

// Start server
app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});
