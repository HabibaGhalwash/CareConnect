const express = require('express');
const router = express.Router();
const con = require('../../config/db');

// ✅ ADD SPECIAL NEEDS TO CHILD
router.post('/child_sn', (req, res) => {

  const { Child_ID, specialNeeds } = req.body;

  if (!Child_ID) {

    return res.status(400).json({
      Status: "Error",
      Message: "Child_ID is required"
    });
  }

  if (!Array.isArray(specialNeeds) || specialNeeds.length === 0) {

    return res.status(200).json({
      Status: "OK",
      Message: "No special needs to add"
    });
  }

  // Verify child exists

  con.query(
    "SELECT Child_ID FROM child WHERE Child_ID = ?",
    [Child_ID],
    (childErr, childResult) => {
      if (childErr) {

        return res.status(500).json({
          Status: "Error",
          Message: `Child verification error: ${childErr.message}`
        });
      }

      if (!childResult || childResult.length === 0) {

        return res.status(400).json({
          Status: "Error",
          Message: `Child ID (${Child_ID}) does not exist.`
        });
      }

      // First, delete existing special needs for this child
      con.query("DELETE FROM child_sn WHERE Child_ID = ?", [Child_ID], (delErr, delResult) => {
        if (delErr) {

          return res.status(500).json({
            Status: "Error",
            Message: delErr.message
          });
        }

        // Insert all new special needs
        let completed = 0;
        let hasError = false;

        specialNeeds.forEach((sntId, index) => {

          con.query(
            "INSERT INTO child_sn (Child_ID, SNT_ID) VALUES (?, ?)",
            [Child_ID, sntId],
            (err, result) => {
              if (err && !hasError) {

                hasError = true;
                return res.status(500).json({
                  Status: "Error",
                  Message: err.message
                });
              }

              completed++;
              if (completed === specialNeeds.length && !hasError) {

                res.json({
                  Status: "OK",
                  Message: "Special needs linked to child successfully"
                });
              }
            }
          );
        });
      });
    }
  );
});

// ✅ GET CHILD NEEDS
router.get('/child_sn', (req, res) => {
  const Child_ID = req.query.id;

  if (!Child_ID) {
    return res.status(400).json({
      Status: "Error",
      Message: "Child_ID is required"
    });
  }

  const sql = `
    SELECT snt.SNT_ID, snt.Special_Need_Types 
    FROM child_sn cs 
    JOIN special_need_type snt ON cs.SNT_ID = snt.SNT_ID 
    WHERE cs.Child_ID = ?
  `;

  con.query(sql, [Child_ID], (err, result) => {
    if (err) {

      return res.status(500).json({
        Status: "Error",
        Message: err.message
      });
    }

    res.json(Array.isArray(result) ? result : []);

  });
});

// ✅ UPDATE (REPLACE ALL NEEDS)
router.put('/child_sn', (req, res) => {

  const { Child_ID, specialNeeds } = req.body;

  if (!Child_ID) {
    return res.status(400).json({
      Status: "Error",
      Message: "Child_ID is required"
    });
  }

  if (!Array.isArray(specialNeeds)) {
    return res.status(400).json({
      Status: "Error",
      Message: "specialNeeds must be an array"
    });
  }

  // Delete all existing special needs
  con.query("DELETE FROM child_sn WHERE Child_ID = ?", [Child_ID], (delErr, delResult) => {
    if (delErr) {

      return res.status(500).json({
        Status: "Error",
        Message: delErr.message
      });
    }

    // If no new needs, just respond with success
    if (specialNeeds.length === 0) {

      return res.json({
        Status: "OK",
        Message: "Special needs updated successfully"
      });
    }

    // Insert all new special needs
    let completed = 0;
    let hasError = false;

    specialNeeds.forEach((sntId) => {
      con.query(
        "INSERT INTO child_sn (Child_ID, SNT_ID) VALUES (?, ?)",
        [Child_ID, sntId],
        (err, result) => {
          if (err && !hasError) {

            hasError = true;
            return res.status(500).json({
              Status: "Error",
              Message: err.message
            });
          }

          completed++;
          if (completed === specialNeeds.length && !hasError) {

            res.json({
              Status: "OK",
              Message: "Special needs updated successfully"
            });
          }
        }
      );
    });
  });
});

// ✅ DELETE CHILD NEEDS
router.delete('/child_sn', (req, res) => {
  const Child_ID = req.query.id;

  if (!Child_ID) {
    return res.status(400).json({
      Status: "Error",
      Message: "Child_ID is required"
    });
  }

  con.query(
    "DELETE FROM child_sn WHERE Child_ID = ?",
    [Child_ID],
    (err, result) => {
      if (err) {

        return res.status(500).json({
          Status: "Error",
          Message: err.message
        });
      }

      res.json({
        Status: "OK",
        Message: "Deleted successfully"
      });
    }
  );
});

module.exports = router;
