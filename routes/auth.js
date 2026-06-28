// backend/routes/auth.js
const router = require('express').Router();
const { login, me, register, listUsers, toggleUser, changePassword } = require('../controllers/authController');
const { authMiddleware, requireRole } = require('../middleware/auth');

router.post('/login',           login);
router.get('/me',               authMiddleware, me);
router.post('/register',        authMiddleware, requireRole('admin'), register);
router.get('/users',            authMiddleware, requireRole('admin'), listUsers);
router.patch('/users/:id',      authMiddleware, requireRole('admin'), toggleUser);
router.post('/change-password', authMiddleware, changePassword);

module.exports = router;
