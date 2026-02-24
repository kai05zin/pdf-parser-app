const express = require('express');
const path = require('path');
const multer = require('multer');
const fs = require('fs');
const PDFParser = require("pdf2json");

// Создаем Express приложение
const app = express();
const PORT = process.env.PORT || 3000;

// Создаем папку для загрузок
const uploadDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadDir)){
    fs.mkdirSync(uploadDir, { recursive: true });
    console.log('Создана папка для загрузок:', uploadDir);
}

// Настройка EJS
app.set('view engine', 'ejs');
app.set('views', __dirname);

// Настройка multer для загрузки файлов
const upload = multer({ 
  dest: uploadDir,
  limits: {
    fileSize: 10 * 1024 * 1024 // 10MB лимит
  },
  fileFilter: (req, file, cb) => {
    if (file.mimetype === 'application/pdf') {
      cb(null, true);
    } else {
      cb(new Error('Только PDF файлы разрешены'), false);
    }
  }
});

// Статические файлы
app.use(express.static(__dirname));

// Главная страница - загрузка PDF
app.get('/', (req, res) => {
    res.render('upload.ejs');
});

// Маршрут для загрузки и обработки PDF
app.post('/upload', (req, res) => {
    upload.single('reportPdf')(req, res, function(err) {
        if (err instanceof multer.MulterError) {
            console.error('Multer error:', err);
            if (err.code === 'LIMIT_FILE_SIZE') {
                return res.status(400).json({ success: false, error: 'Файл слишком большой (максимум 10MB)' });
            }
            return res.status(400).json({ success: false, error: 'Ошибка загрузки файла: ' + err.message });
        } else if (err) {
            console.error('Upload error:', err);
            return res.status(400).json({ success: false, error: err.message });
        }
        
        // Если ошибок нет, продолжаем обработку
        handlePdfUpload(req, res);
    });
});

// Функция обработки PDF
async function handlePdfUpload(req, res) {
    let pdfPath = req.file ? req.file.path : null;

    try {
        if (!req.file) {
            return res.status(400).json({ success: false, error: 'Файл не выбран' });
        }

        console.log('Загружен файл:', req.file.originalname);

        let results = [];

        try {
            const pdfParser = new PDFParser(null, 1); 
            
            await new Promise((resolve, reject) => {
                pdfParser.on("pdfParser_dataError", errData => reject(new Error(errData.parserError)));
                pdfParser.on("pdfParser_dataReady", () => resolve());
                pdfParser.loadPDF(pdfPath);
            });
            
            const rawText = pdfParser.getRawTextContent();
            console.log("Длина извлеченного текста:", rawText.length, "символов");
            
            // Разбиваем на строки и чистим мусор
            const lines = rawText.split('\n')
                .map(line => line.trim())
                .filter(line => {
                    return line.length > 0 && 
                           !line.startsWith("Warning:") && 
                           !line.includes("---Page") &&
                           !line.includes("Индивидуальный") &&
                           !line.includes("Науқас");
                });

            console.log("\n=== НАЙДЕННЫЕ ДАННЫЕ В PDF ===");
            
            let allParsedData = [];
            const regex = /^([А-Яа-яA-Z\s.(),-]{3,})\s+(\d+[.,]?\d*)\s+([%|г\/л|млн\/мкл|фл|пг|г\/дл|тыс\/мкл|мм\/ч|нмоль\/л]+)\s+(.*)$/i;

            // Парсим каждую строку
            lines.forEach(line => {
                const match = line.match(regex);
                if (match) {
                    const [_, name, value, unit, range] = match;
                    
                    allParsedData.push({
                        name: name.trim(),
                        val: parseFloat(value.replace(',', '.')), 
                        unit: unit.trim(),
                        reference: range.trim()
                    });
                    
                    console.log(`✓ ${name.trim()} | ${value} | ${unit}`);
                }
            });
            console.log("==============================\n");

            // Выбираем только нужные анализы
            const targetAnalyses = ['Тестостерон', 'Кортизол', 'Гемоглобин', 'Холестерин', 'Глюкоза', 'Лейкоциты'];
            
            results = targetAnalyses.map(targetName => {
                const found = allParsedData.find(item => item.name.toLowerCase().includes(targetName.toLowerCase()));
                if (found) {
                    return {
                        name: targetName,
                        val: found.val,
                        unit: found.unit,
                        reference: found.reference
                    };
                }
                return null;
            }).filter(item => item !== null);

        } catch (parseErr) {
            console.warn("Парсинг PDF не удался:", parseErr.message);
        }

        // Логируем финальный результат
        console.log("--- ИТОГОВЫЙ ОТВЕТ ДЛЯ САЙТА ---");
        results.forEach(item => console.log(`${item.name}: ${item.val} ${item.unit}`));
        console.log("--------------------------------\n");

        // Удаляем временный файл
        if (pdfPath && fs.existsSync(pdfPath)) {
            fs.unlinkSync(pdfPath);
        }

        // Отправляем ответ на фронтенд
        res.json({
            success: true,
            date: req.body.testDate || new Date().toISOString().split('T')[0],
            testType: req.body.testType || "Invitro Report",
            results: results
        });

    } catch (error) {
        console.error("Критическая ошибка:", error);
        if (pdfPath && fs.existsSync(pdfPath)) {
            fs.unlinkSync(pdfPath);
        }
        res.status(500).json({ success: false, error: error.message });
    }
}

// Запуск сервера
app.listen(PORT, () => {
    console.log(`PDF Parser Server запущен на http://localhost:${PORT}`);
    console.log('Откройте в браузере для загрузки и парсинга PDF файлов');
});
