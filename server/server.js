import express from "express";
import cors from "cors";
import { Pool } from "pg";
import bcrypt from 'bcryptjs';
import CryptoJS from 'crypto-js';
import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CLIENT_BUILD_PATH = path.join(__dirname, '../client/dist');

const app = express();

app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.static(CLIENT_BUILD_PATH));

const db = new Pool({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME
});

db.connect()
    .then((client) => {
        client.release();
        console.log('Connected to PostgreSQL');
    })
    .catch((err) => {
        console.error('Database connection failed:', err);
        process.exit(1);
    });

const SECRET_KEY = process.env.SECRET_KEY;
const UPLOAD_DIR = path.join(__dirname, 'public', 'uploads');

if (!fs.existsSync(UPLOAD_DIR)) {
    fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

function getCryptoKey() {
    return CryptoJS.SHA256(SECRET_KEY);
}

function getCryptoIv() {
    return CryptoJS.enc.Utf8.parse(SECRET_KEY.padEnd(16, '0').slice(0, 16));
}

function encrypt(text) {
    if (text === undefined || text === null) return '';
    const key = getCryptoKey();
    const iv = getCryptoIv();
    return CryptoJS.AES.encrypt(CryptoJS.enc.Utf8.parse(String(text)), key, { iv, mode: CryptoJS.mode.CBC, padding: CryptoJS.pad.Pkcs7 }).toString();
}

function decrypt(text) {
    if (!text) return '';
    try {
        const key = getCryptoKey();
        const iv = getCryptoIv();
        const bytes = CryptoJS.AES.decrypt(text, key, { iv, mode: CryptoJS.mode.CBC, padding: CryptoJS.pad.Pkcs7 });
        const decrypted = bytes.toString(CryptoJS.enc.Utf8);
        if (decrypted) return decrypted;
    } catch (_error) {
        // fall through and try passphrase-based decrypt
    }
    try {
        const bytes = CryptoJS.AES.decrypt(text, SECRET_KEY);
        return bytes.toString(CryptoJS.enc.Utf8);
    } catch (error) {
        return String(text);
    }
}

function saveImageFromDataUrl(dataUrl) {
    if (!dataUrl || typeof dataUrl !== 'string') return '';
    if (!dataUrl.startsWith('data:')) return dataUrl;

    const match = dataUrl.match(/^data:(image\/[^;]+);base64,(.+)$/);
    if (!match) return '';

    const mimeType = match[1];
    const extension = mimeType.split('/')[1].replace('jpeg', 'jpg');
    const buffer = Buffer.from(match[2], 'base64');
    const fileName = `room-${Date.now()}-${Math.round(Math.random() * 1e6)}.${extension}`;
    const filePath = path.join(UPLOAD_DIR, fileName);

    fs.writeFileSync(filePath, buffer);
    return `/uploads/${fileName}`;
}

function normalizeRoomImage(imageInput) {
    if (!imageInput) return '';
    if (typeof imageInput !== 'string') return '';
    if (imageInput.startsWith('data:')) {
        return saveImageFromDataUrl(imageInput);
    }
    return imageInput;
}

app.post('/add_rooms', (req, res) => {
    const roomImagePath = normalizeRoomImage(req.body.room_image);
    const sql = "INSERT INTO rooms (room_name, room_number, room_price, room_image, room_type, room_status, room_label) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id";
    const values = [
        req.body.room_name,
        req.body.room_number,
        req.body.room_price,
        roomImagePath,
        req.body.room_type,
        req.body.room_status,
        req.body.room_label
    ];
    db.query(sql, values, (err, data) => {
        if (err) {
            console.error("Error inserting room:", err);
            return res.status(500).json({ error: "Database query error!", details: err.message });
        }
        return res.status(200).json({ message: "Room added successfully!" });
    });
});

app.get('/get_rooms', (req, res) => {
    const sql = "SELECT * FROM rooms";
    db.query(sql, (err, data) => {
        if (err) {
            console.error("Error fetching rooms:", err);
            return res.status(500).json({ error: "Database query error!" });
        }
        return res.status(200).json(data.rows);
    });
});

app.post('/update_rooms/:id', (req, res) => {
    const roomId = parseInt(req.params.id, 10);
    const roomImagePath = normalizeRoomImage(req.body.room_image);
    const sql = "UPDATE rooms SET room_name = $1, room_number = $2, room_price = $3, room_image = $4, room_type = $5, room_status = $6, room_label = $7 WHERE id = $8";
    const values = [
        req.body.room_name,
        req.body.room_number,
        req.body.room_price,
        roomImagePath,
        req.body.room_type,
        req.body.room_status,
        req.body.room_label,
        roomId
    ];
    
    db.query(sql, values, (err, result) => {
        if (err) {
            console.error("Error updating room:", err);
            return res.status(500).json({ error: "Database query error!", details: err.message });
        }
        if (result.rowCount === 0) {
            return res.status(404).json({ error: "Room not found!" });
        }
        return res.status(200).json({ message: "Room updated successfully!", affectedRows: result.rowCount });
    });
});
   
app.delete('/delete_room/:id', (req, res) => {
    const sql = "DELETE FROM rooms WHERE id = $1";
    const roomId = req.params.id;
    db.query(sql, [roomId], (err, result) => {
        if (err) {
            console.error("Error deleting room:", err);
            return res.status(500).json({ error: "Database error!" });
        }
        if (result.rowCount === 0) {
            return res.status(404).json({ error: "Room not found" });
        }
        return res.status(200).json({ message: "Room deleted successfully" });
    });
});

app.delete('/delete_guest_arrival/:id', (req, res) => {
    const sql = "DELETE FROM guest WHERE id = $1";
    const guestId = req.params.id;
    db.query(sql, [guestId], (err, result) => {
        if (err) {
            console.error("Error deleting guest arrival:", err);
            return res.status(500).json({ error: "Database error!" });
        }
        if (result.rowCount === 0) {
            return res.status(404).json({ error: "Guest arrival not found" });
        }
        return res.status(200).json({ message: "Guest arrival deleted successfully" });
    });
});


app.get('/get_user_accounts', (req, res) => {
    const sql = "SELECT id, name, email, role, created_at FROM admins";
    db.query(sql, (err, data) => {
        if (err) {
            console.error("Error fetching admin accounts:", err);
            return res.status(500).json({ error: "Database query error!" });
        }
        const decryptedData = data.rows
            .map((item) => ({
                ...item,
                name: decrypt(item.name),
                email: decrypt(item.email)
            }))
            .sort((a, b) => a.name.localeCompare(b.name));
        return res.status(200).json(decryptedData);
    });
});

app.post('/add_user_account', (req, res) => {
    // Create admin account (all users are stored in `admins` table)
    const sql = "INSERT INTO admins (name, email, password, role) VALUES ($1, $2, $3, $4) RETURNING id";
    const plain = req.body.password || '';
    const hashed = bcrypt.hashSync(plain, 10);
    const encryptedName = req.body.name ? encrypt(req.body.name) : '';
    const encryptedEmail = req.body.email ? encrypt(req.body.email) : '';
    const values = [
        encryptedName,
        encryptedEmail,
        hashed,
        req.body.role || ''
    ];
    db.query(sql, values, (err, data) => {
        if (err) {
            console.error("Error adding admin account:", err);
            return res.status(500).json({ error: "Database query error!", details: err.message });
        }
        return res.status(200).json({ message: "Admin account created successfully",});
    });
});

app.post('/update_user_account/:id', async (req, res) => {
    const userId = parseInt(req.params.id, 10);
    if (Number.isNaN(userId)) {
        return res.status(400).json({ error: 'Invalid user ID' });
    }

    const encryptedName = req.body.name ? encrypt(req.body.name) : null;
    const encryptedEmail = req.body.email ? encrypt(req.body.email) : null;
    const hashedPassword = req.body.password ? bcrypt.hashSync(req.body.password, 10) : null;

    const sql = `
        UPDATE admins
        SET
            name = COALESCE($1, name),
            email = COALESCE($2, email),
            role = COALESCE(NULLIF($3, ''), role),
            password = COALESCE($4, password)
        WHERE id = $5
    `;
    const values = [
        encryptedName,
        encryptedEmail,
        req.body.role || null,
        hashedPassword,
        userId
    ];

    db.query(sql, values, (err, result) => {
        if (err) {
            console.error('Error updating admin account:', err);
            return res.status(500).json({ error: 'Database query error!', details: err.message });
        }
        if (result.rowCount === 0) {
            return res.status(404).json({ error: 'Admin account not found' });
        }
        return res.status(200).json({ message: 'Admin account updated successfully' });
    });
});

app.delete('/delete_user_account/:id', (req, res) => {
    const userId = req.params.id;
    const sql = "DELETE FROM admins WHERE id = $1";
    db.query(sql, [userId], (err, result) => {
        if (err) {
            console.error("Error deleting admin account:", err);
            return res.status(500).json({ error: "Database error!" });
        }
        if (result.rowCount === 0) {
            return res.status(404).json({ error: "Admin account not found" });
        }
        return res.status(200).json({ message: "Admin account deleted successfully" });
    });
});

app.post('/login', (req, res) => {
    const { email, password } = req.body || {};
    if (!email || !password) {
        return res.status(400).json({ error: 'Email and password are required' });
    }

    const sql = 'SELECT id, name, email, role, password FROM admins WHERE email = $1';
    db.query(sql, [encrypt(email)], (err, results) => {
        if (err) {
            console.error('Error during login:', err);
            return res.status(500).json({ error: 'Database query error', details: err.message });
        }

        const handleUserRow = (userRow) => {
            const user = { ...userRow };
            user.name = decrypt(user.name);
            user.email = decrypt(user.email);
            const hash = user.password || '';
            const isBcrypt = hash.startsWith('$2a$') || hash.startsWith('$2b$') || hash.startsWith('$2y$');

            const finishLogin = () => {
                delete user.password;
                console.log('Login successful for:', user.email, 'role:', user.role);
                return res.status(200).json({ message: 'Login successful', user });
            };

            if (isBcrypt) {
                bcrypt.compare(password, hash, (bcryptErr, same) => {
                    if (bcryptErr) {
                        console.error('Bcrypt compare error:', bcryptErr);
                        return res.status(500).json({ error: 'Server error' });
                    }
                    if (!same) {
                        return res.status(401).json({ error: 'Invalid email or password' });
                    }
                    finishLogin();
                });
                return;
            }

            if (password === hash) {
                const newHash = bcrypt.hashSync(password, 10);
                db.query('UPDATE admins SET password = $1 WHERE email = $2', [newHash, encrypt(email)], (updateErr) => {
                    if (updateErr) {
                        console.error('Error migrating plaintext password:', updateErr);
                    }
                    finishLogin();
                });
                return;
            }

            return res.status(401).json({ error: 'Invalid email or password' });
        };

        if (results.rows.length === 0) {
            // Legacy fallback for accounts stored with plain email.
            db.query(sql, [email], (legacyErr, legacyResults) => {
                if (legacyErr) {
                    console.error('Error during legacy login:', legacyErr);
                    return res.status(500).json({ error: 'Database query error', details: legacyErr.message });
                }
                if (legacyResults.rows.length === 0) {
                    return res.status(401).json({ error: 'Invalid email or password' });
                }
                handleUserRow(legacyResults.rows[0]);
            });
            return;
        }

        handleUserRow(results.rows[0]);
    });
});

app.post('/add_reservation', (req, res) => {
    const sql = "INSERT INTO reservations ( last_name, first_name, num_guests, phone_number, email, check_in_date, check_out_date, notes, res_status, room_id, room_price, total_price) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id";
    const normalizedRoomPrice = req.body.room_price ? parseFloat(String(req.body.room_price).replace(/,/g, '')) : null;
    const normalizedTotalPrice = req.body.total_price ? parseFloat(String(req.body.total_price).replace(/,/g, '')) : null;
    const finalTotalPrice = Number.isFinite(normalizedTotalPrice) ? normalizedTotalPrice : null;
    const values = [
        encrypt(req.body.last_name || ''),
        encrypt(req.body.first_name || ''),
        parseInt(req.body.num_guests, 10) || 0,
        encrypt(req.body.phone_number || ''),
        encrypt(req.body.email || ''),
        req.body.check_in_date || null,
        req.body.check_out_date || null,
        encrypt(req.body.notes || ''),
        req.body.status || 'pending',
        req.body.room_id || null,
        normalizedRoomPrice,
        finalTotalPrice
    ];

    db.query(sql, values, (err, data) => {
        if (err) {
            console.error('Error inserting reservation:', err);
            return res.status(500).json({
                error: 'Database query error!',
                details: err.message
            });
        }
        console.log('Reservation added successfully');
        return res.status(200).json({
            message: 'Reservation saved successfully!',
            reservationId: data.rows[0]?.id ?? null
        });

    });

});

app.post('/add_feedback', (req, res) => {
    const sql = "INSERT INTO feedback (name, email, message, created_at) VALUES ($1, $2, $3, $4) RETURNING id";
    const values = [
        encrypt(req.body.name),
        encrypt(req.body.email),
        encrypt(req.body.message),
        new Date()
    ];

    db.query(sql, values, (err, data) => {
        if (err) {
            console.error("Error inserting feedback:", err);
            return res.status(500).json({ error: "Database query error!", details: err.message });
        }
        return res.status(200).json({ message: "Feedback submitted successfully!", feedbackId: data.rows[0]?.id ?? null });
    });
});

app.get('/get_feedback', (req, res) => {
    const sql = "SELECT id, name, email, message, created_at FROM feedback ORDER BY created_at DESC";
    db.query(sql, (err, data) => {
        if (err) {
            console.error("Error fetching feedback:", err);
            return res.status(500).json({ error: "Database query error!", details: err.message });
        }
        const decryptedData = data.rows.map((item) => ({
            ...item,
            name: decrypt(item.name),
            email: decrypt(item.email),
            message: decrypt(item.message)
        }));
        return res.status(200).json(decryptedData);
    });
});

app.delete('/delete_feedback/:id', (req, res) => {
    const feedbackId = parseInt(req.params.id, 10);
    if (Number.isNaN(feedbackId)) {
        return res.status(400).json({ error: 'Invalid feedback ID.' });
    }

    const sql = 'DELETE FROM feedback WHERE id = $1';
    db.query(sql, [feedbackId], (err, result) => {
        if (err) {
            console.error('Error deleting feedback:', err);
            return res.status(500).json({ error: 'Database error.' });
        }
        if (result.rowCount === 0) {
            return res.status(404).json({ error: 'Feedback not found.' });
        }
        return res.status(200).json({ message: 'Feedback deleted successfully.' });
    });
});

app.get('/get_reservations', (req, res) => {
    const sql = `
        SELECT
            r.*,
            COALESCE(
                NULLIF(regexp_replace(r.room_price::text, '[^0-9.]', '', 'g'), '')::numeric,
                NULLIF(regexp_replace(rm.room_price::text, '[^0-9.]', '', 'g'), '')::numeric
            ) AS room_price,
            COALESCE(rm.room_number::text, 'N/A') AS room_number,
            rm.room_name,
            rm.room_label,
            GREATEST((r.check_out_date::date - r.check_in_date::date), 1) AS nights,
            COALESCE(
                NULLIF(regexp_replace(r.room_price::text, '[^0-9.]', '', 'g'), '')::numeric,
                NULLIF(regexp_replace(rm.room_price::text, '[^0-9.]', '', 'g'), '')::numeric
            ) * GREATEST((r.check_out_date::date - r.check_in_date::date), 1) AS total_price
        FROM reservations r
        LEFT JOIN rooms rm ON r.room_id = rm.id
        ORDER BY r.id DESC
    `;
    db.query(sql, (err, data) => {
        if (err) {
            console.error("Error fetching reservations:", err);
            return res.status(500).json({ error: "Database query error!" });
        }
        const decryptedData = data.rows.map((item) => {
            const first = decrypt(item.first_name);
            const last = decrypt(item.last_name);
            return {
                ...item,
                first_name: first,
                last_name: last,
                guest_name: (first + ' ' + last).trim(),
                phone_number: decrypt(item.phone_number),
                email: decrypt(item.email),
                notes: decrypt(item.notes),
            };
        });
        return res.status(200).json(decryptedData);
    });
});

app.post('/add_guest_arrival', (req, res) => {
    console.log('Received add_guest_arrival payload:', req.body);
    const sql = "INSERT INTO guest (number_of_guests, food_service, total_price, created_at) VALUES ($1, $2, $3, $4) RETURNING id";
    const values = [
        req.body.number_of_guests,
        req.body.food_service,
        req.body.total_price,
        req.body.created_at || new Date()
    ];

    db.query(sql, values, (err, data) => {
        if (err) {
            console.error("Error inserting guest arrival:", err);
            return res.status(500).json({ error: "Database query error!", details: err.message });
        }
        return res.status(200).json({ message: "Guest arrival recorded successfully!",});
    });
});

app.get('/get_guest_arrivals', (req, res) => {
    const sql = "SELECT * FROM guest ORDER BY created_at DESC";
    db.query(sql, (err, data) => {
        if (err) {
            console.error("Error fetching guest arrivals:", err);
            return res.status(500).json({ error: "Database query error!" });
        }
        return res.status(200).json(data.rows);
    });
});

app.get('/', (req, res) => {
    res.json({ status: 'ok', message: 'Guest arrival backend is running' });
});


app.post('/update_reservation/:id', async (req, res) => {
    const reservationId = parseInt(req.params.id, 10);
    if (Number.isNaN(reservationId)) {
        return res.status(400).json({ error: 'Invalid reservation ID.' });
    }

    const { status } = req.body;
    const allowedStatuses = ['pending', 'confirmed', 'cancelled'];
    if (status != null && !allowedStatuses.includes(status)) {
        return res.status(400).json({ error: 'Invalid status.' });
    }

    const parsePrice = (value) => {
        if (value == null || value === '') return null;
        const parsed = parseFloat(String(value).replace(/,/g, ''));
        return Number.isFinite(parsed) ? parsed : null;
    };

    const roomPrice = parsePrice(req.body.room_price);
    const checkInDate = req.body.check_in_date || null;
    const checkOutDate = req.body.check_out_date || null;
    const statusValue = status || null;

    const sql = `
        UPDATE reservations
        SET first_name = COALESCE(NULLIF($1, ''), first_name),
            last_name = COALESCE(NULLIF($2, ''), last_name),
            num_guests = COALESCE($3, num_guests),
            phone_number = COALESCE(NULLIF($4, ''), phone_number),
            email = COALESCE(NULLIF($5, ''), email),
            check_in_date = COALESCE(NULLIF($6::text, '')::date, check_in_date),
            check_out_date = COALESCE(NULLIF($7::text, '')::date, check_out_date),
            notes = COALESCE(NULLIF($8, ''), notes),
            room_id = COALESCE($9, room_id),
            room_price = COALESCE($10, room_price),
            total_price = CASE
                WHEN COALESCE(NULLIF($6::text, '')::date, check_in_date) IS NOT NULL
                  AND COALESCE(NULLIF($7::text, '')::date, check_out_date) IS NOT NULL
                  AND COALESCE($10, room_price) IS NOT NULL
                  AND COALESCE(NULLIF($7::text, '')::date, check_out_date) > COALESCE(NULLIF($6::text, '')::date, check_in_date)
                THEN GREATEST((COALESCE(NULLIF($7::text, '')::date, check_out_date) - COALESCE(NULLIF($6::text, '')::date, check_in_date)), 1) * COALESCE($10, room_price)
                ELSE total_price
            END,
            res_status = COALESCE(NULLIF($11, ''), res_status)
        WHERE id = $12
    `;

    const values = [
        req.body.first_name ? encrypt(req.body.first_name) : null,
        req.body.last_name ? encrypt(req.body.last_name) : null,
        req.body.num_guests != null ? parseInt(req.body.num_guests, 10) || 0 : null,
        req.body.phone_number ? encrypt(req.body.phone_number) : null,
        req.body.email ? encrypt(req.body.email) : null,
        checkInDate,
        checkOutDate,
        req.body.notes ? encrypt(req.body.notes) : null,
        req.body.room_id != null ? parseInt(req.body.room_id, 10) || null : null,
        roomPrice,
        statusValue,
        reservationId
    ];

    db.query(sql, values, (err, result) => {
        if (err) {
            console.error('Error updating reservation:', err);
            return res.status(500).json({ error: 'Database query error.', details: err.message });
        }
        if (result.rowCount === 0) {
            return res.status(404).json({ error: 'Reservation not found.' });
        }
        return res.status(200).json({ message: 'Reservation updated successfully.' });
    });
});

app.delete('/delete_reservation/:id', (req, res) => {
    const reservationId = parseInt(req.params.id, 10);
    if (Number.isNaN(reservationId)) {
        return res.status(400).json({ error: 'Invalid reservation ID.' });
    }

    const sql = 'DELETE FROM reservations WHERE id = $1';
    db.query(sql, [reservationId], (err, result) => {
        if (err) {
            console.error('Error deleting reservation:', err);
            return res.status(500).json({ error: 'Database error.' });
        }
        if (result.rowCount === 0) {
            return res.status(404).json({ error: 'Reservation not found.' });
        }
        return res.status(200).json({ message: 'Reservation deleted successfully.' });
    });
});

app.get('/', (req, res) => {
    const indexPath = path.join(CLIENT_BUILD_PATH, 'index.html');
    if (fs.existsSync(indexPath)) {
        return res.sendFile(indexPath);
    }
    return res.status(404).send('Not found');
});

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => {
    console.log(`Server is running on http://localhost:${PORT}`);
});
