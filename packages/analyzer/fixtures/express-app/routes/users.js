const express = require("express");
const { findUser, saveUser } = require("../services/users");

const router = express.Router();

function showUser(req, res) {
  res.json(findUser(req.params.id));
}

router.get("/:id", showUser);
router.post("/", (req, res) => {
  res.json(saveUser(req.body));
});

module.exports = router;
