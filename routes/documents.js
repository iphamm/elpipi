// backend/routes/documents.js
const router  = require('express').Router();
const multer  = require('multer');
const path    = require('path');
const fs      = require('fs');
const { authMiddleware, requireRole } = require('../middleware/auth');
const {
  uploadDocument, listDocuments, getDocument, deleteDocument, toggleArchive, getAvailableYears
} = require('../controllers/documentController');

const uploadPath = process.env.UPLOAD_PATH || './uploads';
if (!fs.existsSync(uploadPath)) fs.mkdirSync(uploadPath, { recursive: true });

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadPath),
  filename: (req, file, cb) => {
    const unique = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
    cb(null, unique + path.extname(file.originalname));
  }
});

const upload = multer({
  storage,
  limits: { fileSize: (parseInt(process.env.MAX_FILE_SIZE_MB) || 50) * 1024 * 1024 },
  fileFilter: (req, file, cb) =>
    file.mimetype === 'application/pdf' ? cb(null, true) : cb(new Error('Hanya file PDF yang diperbolehkan.'))
});

router.use(authMiddleware);

router.get('/years',         getAvailableYears);
router.get('/',               listDocuments);
router.get('/:id',            getDocument);
router.post('/upload',        requireRole('admin','analyst'), upload.single('pdf'), uploadDocument);
router.delete('/:id',         requireRole('admin'), deleteDocument);
router.patch('/:id/archive',  requireRole('admin','analyst'), toggleArchive);

module.exports = router;
