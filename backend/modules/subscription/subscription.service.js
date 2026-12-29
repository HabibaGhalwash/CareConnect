const express = require('express');
const router = express.Router();

// Connect to Database
const con = require('../../config/db');

router.get('/', (req, res) => {
  res.status(200).send("<H1>Welcome TO subscription.server.js Server</H1>");
});

// GET /subscription      -> all subscription
router.get('/subscription', (req, res) => {
    const SID = req.query.id;
  
    let sql = 'SELECT * FROM subscription';
    let params = [];
  
    if (SID && SID !== '%') {
      const idNum = Number(SID);
      if (!Number.isInteger(idNum)) {
        return res.status(400).json({ error: "Query param 'id' must be an integer or '%'." });
      }
  
      sql += ' WHERE SID = ?';
      params = [idNum];
    }
  
    con.query(sql, params, function (err, result, fields) {
      if (err) {

        return res.status(500).json({ error: err.message });
      }
      res.json(result);

    });
  });
   // POST /subscription to create a new record
router.post('/subscription', (req, res) => {

    const { SID,Offer_Details, Price } = req.body || {};
  
    if (!SID || !Offer_Details || !Price) {
      return res
        .status(400)
        .json({ Status: "Error", Message: "SID,Offer_Details, and Price are required" });
    }
  
    const sql = "INSERT INTO subscription (`SID`,`Offer_Details`, `Price`) VALUES (?,?,?)";
  
    con.query(sql, [SID,Offer_Details, Price], function (err, result, fields) {
      if (err) {

        return res.status(500).json({ Status: "Error", Message: err.message });
      }
      res.json({ Status: "OK", Message: "Record Added Successfully with Id " + result.insertId });

    });
  });
  //del
  router.delete('/subscription',(req,res)=>{
    var SID= req.query.id;
    con.query("DELETE FROM subscription where SID = ?", [SID], function (err, result, fields) {
      if (err) return res.status(500).json({Status:'Error', Message:'Database error'});
      if (result.affectedRows === 0) {
        return res.status(404).json({
          Status: "Not Found",
          Message: "Record Id [" + SID + "] does not exist"
        });
      }
      res.json({"Status":"OK", "Message" : "Record Id ["+req.query.id+"] deleted Successfully"});

    });
  });
  //put
  router.put('/subscription', (req, res) => {

    var SID = req.query.id;
  
    con.query(
      "UPDATE subscription SET `Offer_Details` = ?, `Price` = ? WHERE SID = ?",
      [
        req.body.Offer_Details,
        req.body.Price,
        SID
      ],
      function (err, result, fields) {
        if (err) {

          return res.status(500).json({ "Status": "Error", "Message": err.message });
        }
         if (result.affectedRows === 0) {
        return res.json({
          "Status": "Error",
          "Message": "Record not found"
        });
      }

      if (result.changedRows === 0) {
        return res.json({
          "Status": "OK",
          "Message": "No changes made (same data sent)"
        });
      }
       return res.json({ "Status": "OK", "Message": "Record Id [" + SID + "] is Updated Successfully" });

      }
    );
  });
  //SEARCH
router.get('/search', (req, res) => {
  const keyword = req.query.keyword;
  const keyvalue = req.query.keyvalue;
  const sort = req.query.sort;

  con.query(
      "SELECT * FROM subscription where " + keyword + " = ? order by SID  " + sort,
      [keyvalue],
      function (err, result, fields) {
          if (err) {
              res.json({ "Status": "Error", "Message": err });
          } else {
              res.json(result);

          }
      }
  );

});

module.exports = router;