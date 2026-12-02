const express = require('express');
const router = express.Router();
const { listHubUpgrades, getHubQuestProgress, setHubUpgrades } = require('../../services/saveService');
const { resolveKey } = require('../lib/context');
const { handle, handleMutation } = require('../lib/handler');

router.get('/hub-upgrades', handle(async (req, res) => {
  const upgrades = await listHubUpgrades(resolveKey(req));
  res.json(upgrades);
}));

router.get('/hub-upgrades/quest-progress', handle(async (req, res) => {
  res.json(await getHubQuestProgress(resolveKey(req)));
}));

router.post('/hub-upgrades', handleMutation('hub-upgrades', req => setHubUpgrades(resolveKey(req), req.body.tags)));

module.exports = router;
