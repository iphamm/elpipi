// backend/routes/notes.js
const router = require('express').Router();
const { authMiddleware } = require('../middleware/auth');
const { listNotes, createNote, updateNote, deleteNote } = require('../controllers/notesController');

router.use(authMiddleware);
router.get('/',       listNotes);
router.post('/',      createNote);
router.put('/:id',    updateNote);
router.delete('/:id', deleteNote);

module.exports = router;
