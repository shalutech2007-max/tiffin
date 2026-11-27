# Tiffin: Zomato-style app for tiffin kitchens

Backend: Python FastAPI. Frontend: React (Vite). Database: SQLite locally, Postgres (Neon free) when live.

## Run on your computer
Backend (terminal 1):
    cd backend
    python -m venv venv
    venv\Scripts\activate        (Windows)   |   source venv/bin/activate   (Mac/Linux)
    pip install -r requirements.txt
    uvicorn main:app --reload
Frontend (terminal 2):
    cd frontend
    npm install
    npm run dev
Open http://localhost:5173. Log in with any 10-digit number; the OTP shows on screen (test mode) and in the backend terminal.

## Make it live (all free tiers)
1. Database: create a project on neon.tech, copy the connection string.
2. Backend: push this folder to GitHub, create a Web Service on render.com with root `backend`,
   build `pip install -r requirements.txt`, start `uvicorn main:app --host 0.0.0.0 --port $PORT`.
   Environment: DATABASE_URL (Neon string), SECRET_KEY (long random text), FRONTEND_URL (your Vercel URL), DEV_OTP=1 for now.
3. Frontend: import the repo on vercel.com with root `frontend`, set VITE_API_URL to your Render URL.
4. Real SMS OTP: get a Twilio account, set TWILIO_SID, TWILIO_TOKEN, TWILIO_FROM on Render, then set DEV_OTP=0.
   (For India, MSG91 or Fast2SMS are cheaper; swap the `send_sms` function in main.py.)

## Next features
Online payments (Razorpay), weekly/monthly subscriptions, ratings after delivery, delivery slots, photos for kitchens and meals, admin approval of new kitchens.
