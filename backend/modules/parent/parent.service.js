const express = require('express');
const router = express.Router();

// Connect to Database
const con = require('../../config/db');

router.get('/', (req, res) => {
  res.status(200).send("<H1>Welcome TO parent.service.js Server</H1>");
});

// GET /parent -> all parents or specific parent by id
router.get('/parent', (req, res) => {
  const P_ID = req.query.id;
  let sql = 'SELECT * FROM parent';
  let params = [];

  if (P_ID && P_ID !== '%') {
    const idNum = Number(P_ID);
    if (!Number.isInteger(idNum)) {
      return res.status(400).json({ 
        Status: "Error",
        Message: "Query param 'id' must be an integer or '%'." 
      });
    }
    sql += ' WHERE P_ID = ?';
    params = [idNum];
  }

  con.query(sql, params, function (err, result, fields) {
    if (err) {

      return res.status(500).json({ 
        Status: "Error",
        Message: err.message 
      });
    }
    // Always return array
    res.json(Array.isArray(result) ? result : []);

  });
});

// POST /parent to create a new record (SIGNUP)
router.post('/parent', (req, res) => {

  const { Full_Name, Email, Location, Password, Phone, SID, B_ID, CT_ID } = req.body || {};

  // Validation
  if (!Full_Name || !Email || !Location || !Password || !Phone) {

    return res.status(400).json({ 
      Status: "Error", 
      Message: "Full_Name, Email, Location, Password and Phone are required" 
    });
  }

  // Check if email already exists
  con.query("SELECT P_ID FROM parent WHERE Email = ?", [Email], (checkErr, checkResult) => {
    if (checkErr) {

      return res.status(500).json({ 
        Status: "Error", 
        Message: checkErr.message 
      });
    }

    if (checkResult && checkResult.length > 0) {

      return res.status(400).json({ 
        Status: "Error", 
        Message: "Email already registered" 
      });
    }

    // Insert new parent
    const sql = "INSERT INTO parent (Full_Name, Email, Location, Password, Phone, SID, B_ID, CT_ID) VALUES (?, ?, ?, ?, ?, ?, ?, ?)";
    const values = [
      Full_Name,
      Email,
      Location,
      Password,
      Phone,
      SID == null ? null : SID,
      B_ID == null ? null : B_ID,
      CT_ID == null ? null : CT_ID
    ];

    con.query(sql, values, function (err, result, fields) {
      if (err) {

        return res.status(500).json({ 
          Status: "Error", 
          Message: err.message 
        });
      }

      // Return full parent data including P_ID
      res.status(201).json({
        Status: "OK",
        Message: "Parent account created successfully",
        P_ID: result.insertId,
        Full_Name: Full_Name,
        Email: Email,
        Location: Location,
        Phone: Phone,
        token: require("../../auth").issue("parent", result.insertId)
      });
    });
  });
});

// DELETE /parent?id=X
router.delete('/parent', (req, res) => {
  const P_ID = req.query.id;

  if (!P_ID) {
    return res.status(400).json({
      Status: "Error",
      Message: "P_ID is required"
    });
  }

  con.query("DELETE FROM parent WHERE P_ID = ?", [P_ID], function (err, result, fields) {
    if (err) {

      return res.status(500).json({
        Status: "Error",
        Message: err.message
      });
    }

    if (result.affectedRows === 0) {
      return res.status(404).json({
        Status: "Not Found",
        Message: "Record Id [" + P_ID + "] does not exist"
      });
    }

    res.json({
      Status: "OK",
      Message: "Record Id [" + P_ID + "] deleted Successfully"
    });
  });
});

// PUT /parent?id=X - Update parent
router.put('/parent', (req, res) => {

  const P_ID = req.query.id;

  if (!P_ID) {
    return res.status(400).json({
      Status: "Error",
      Message: "P_ID is required"
    });
  }

  con.query(
    "UPDATE parent SET Full_Name = ?, Email = ?, Location = ?, Password = COALESCE(?, Password), Phone = ?, SID = COALESCE(?, SID), B_ID = COALESCE(?, B_ID), CT_ID = COALESCE(?, CT_ID) WHERE P_ID = ?",
    [
      req.body.Full_Name,
      req.body.Email,
      req.body.Location,
      req.body.Password,
      req.body.Phone,
      req.body.SID,
      req.body.B_ID,
      req.body.CT_ID,
      P_ID
    ],
    function (err, result, fields) {
      if (err) {

        return res.status(500).json({
          Status: "Error",
          Message: err.message
        });
      }

      if (result.affectedRows === 0) {
        return res.status(404).json({
          Status: "Error",
          Message: "Record not found"
        });
      }

      if (result.changedRows === 0) {
        return res.json({
          Status: "OK",
          Message: "No changes made (same data sent)"
        });
      }

      return res.json({
        Status: "OK",
        Message: "Record Id [" + P_ID + "] is Updated Successfully"
      });
    }
  );
});

// GET /parent/search - Search parents
router.get('/search', (req, res) => {
  const { keyword, keyvalue, sort } = req.query;

  if (!keyword || !keyvalue) {
    return res.status(400).json({
      Status: "Error",
      Message: "keyword and keyvalue are required"
    });
  }

  con.query(
    "SELECT * FROM parent WHERE " + keyword + " = ? ORDER BY P_ID " + (sort || "ASC"),
    [keyvalue],
    function (err, result, fields) {
      if (err) {

        return res.status(500).json({
          Status: "Error",
          Message: err.message
        });
      }

      res.json(Array.isArray(result) ? result : []);

    }
  );
});

module.exports = router;
