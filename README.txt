DOT PULSE - HACKATHON PROTOTYPE
===============================

REQUIREMENTS
------------
Install Node.js (LTS) on your laptop.

PROJECT FILES
-------------
package.json
server.js
.env.example
public/index.html
public/style.css
public/app.js
public/control-room.html
public/control-room.js

RUN LOCALLY
-----------
1. Open this DOT-PULSE folder in VS Code.
2. Open Terminal > New Terminal.
3. Run: npm install
4. Run: npm start
5. Open: http://localhost:3000
6. Open the control room in another tab:
   http://localhost:3000/control-room

TEST THE FIVE-MINUTE FLOW
-------------------------
1. Open the user app.
2. Click SIMULATE POSSIBLE INCIDENT.
3. The safety prompt appears with 05:00.
4. Open the control-room tab. The pending report appears live.
5. Click I'M SAFE to cancel the pending report.
6. Repeat the demo and click NEED HELP to escalate immediately.
7. To test automatic expiry, create another demo and wait five minutes.
   The server then changes the report to ESCALATED_SIMULATED.

EMAIL SETUP (OPTIONAL)
----------------------
1. Make a copy of .env.example and name it .env.
2. Fill in SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASS,
   TEST_ALERT_EMAIL and optionally EMAIL_FROM.
3. Use an inbox you own or are authorized to test.
4. Restart the server after editing .env.

Do not put .env in a public repository or share SMTP credentials.
Do not configure a police address. This project sends test email only.

PHONE SENSOR TESTING
--------------------
For local laptop testing, http://localhost:3000 is a secure context.
For a phone on the same Wi-Fi, localhost will not refer to your laptop.
Phone sensor and microphone access generally require HTTPS. Deploy only
to a private test environment when ready, or use an HTTPS development
tunnel with care. Browser support and background operation vary.

IMPORTANT LIMITATIONS
---------------------
- Browser motion sensors may not exist on laptops.
- Microphone readings are relative amplitude, not a reliable collision classifier.
- A loud sound or sudden movement can cause false positives.
- Browser monitoring cannot be guaranteed while the page is closed or the
  phone is locked.
- The backend timer runs only while the Node server process is running.
- Incident records are held in memory and disappear when the server restarts.
- Emails are sent only to TEST_ALERT_EMAIL and clearly marked as prototype tests.
- No report is sent to police or emergency services.
- This is not a certified safety product. Never rely on it in an emergency.
