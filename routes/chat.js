// backend/routes/chat.js
const router = require('express').Router();
const { authMiddleware } = require('../middleware/auth');
const { createSession, listSessions, getMessages, sendMessage, deleteSession } = require('../controllers/chatController');

router.use(authMiddleware);
router.post('/sessions',             createSession);
router.get('/sessions',              listSessions);
router.get('/sessions/:id/messages', getMessages);
router.post('/sessions/:id/message', sendMessage);
router.delete('/sessions/:id',       deleteSession);

module.exports = router;
