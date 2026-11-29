import os, re, time, hmac, secrets, hashlib, datetime as dt
from typing import Optional, List
import jwt, requests
from fastapi import FastAPI, Depends, HTTPException, Header
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from sqlalchemy import create_engine, Column, Integer, String, Float, ForeignKey, DateTime, Text
from sqlalchemy.orm import sessionmaker, declarative_base, relationship, Session

DB_URL = os.getenv("DATABASE_URL") or "sqlite:///./tiffin.db"
if DB_URL.startswith("postgres://"):
    DB_URL = DB_URL.replace("postgres://", "postgresql://", 1)
engine = create_engine(DB_URL, pool_pre_ping=True,
                       connect_args={"check_same_thread": False} if DB_URL.startswith("sqlite") else {})
SessionLocal = sessionmaker(bind=engine, autoflush=False)
Base = declarative_base()
SECRET = os.getenv("SECRET_KEY", "dev-secret")
DEV_OTP = os.getenv("DEV_OTP", "1") == "1"


class User(Base):
    __tablename__ = "users"
    id = Column(Integer, primary_key=True)
    email = Column(String, unique=True, index=True)
    name = Column(String, default="")
    phone = Column(String, default="")
    address = Column(Text, default="")

class Otp(Base):
    __tablename__ = "otps"
    id = Column(Integer, primary_key=True)
    email = Column(String, index=True)
    code_hash = Column(String)
    attempts = Column(Integer, default=0)
    expires = Column(Float)
    created = Column(Float)

class Provider(Base):
    __tablename__ = "providers"
    id = Column(Integer, primary_key=True)
    owner_id = Column(Integer, ForeignKey("users.id"), nullable=True)
    name = Column(String)
    area = Column(String)
    description = Column(Text, default="")
    rating = Column(Float, default=4.3)
    items = relationship("MenuItem", cascade="all,delete-orphan")

class MenuItem(Base):
    __tablename__ = "menu_items"
    id = Column(Integer, primary_key=True)
    provider_id = Column(Integer, ForeignKey("providers.id"))
    meal_type = Column(String)  # lunch | dinner
    name = Column(String)
    description = Column(Text, default="")
    price = Column(Float)

class Order(Base):
    __tablename__ = "orders"
    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"))
    provider_id = Column(Integer, ForeignKey("providers.id"))
    total = Column(Float)
    address = Column(Text)
    phone = Column(String, default="")
    status = Column(String, default="placed")  # placed > accepted > delivered / cancelled
    created = Column(DateTime, default=dt.datetime.utcnow)
    items = relationship("OrderItem", cascade="all,delete-orphan")
    provider = relationship("Provider")

class OrderItem(Base):
    __tablename__ = "order_items"
    id = Column(Integer, primary_key=True)
    order_id = Column(Integer, ForeignKey("orders.id"))
    name = Column(String)
    meal_type = Column(String)
    price = Column(Float)
    qty = Column(Integer)

Base.metadata.create_all(engine)

app = FastAPI(title="Tiffin API")

frontend_url = os.getenv("FRONTEND_URL", "https://tiffin-kappa.vercel.app").strip().rstrip("/")

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        frontend_url,
        "https://tiffin-kappa.vercel.app",
        "http://localhost:5173",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

@app.get("/")
def home():
    return {
        "message": "Tiffin Management System Backend is Running"
    }


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()

def current_user(authorization: Optional[str] = Header(None), db: Session = Depends(get_db)):
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(401, "Please log in")
    try:
        uid = int(jwt.decode(authorization[7:], SECRET, algorithms=["HS256"])["sub"])
    except Exception:
        raise HTTPException(401, "Session expired, please log in again")
    user = db.get(User, uid)
    if not user:
        raise HTTPException(401, "Please log in")
    return user

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
BREVO_KEY = os.getenv("BREVO_API_KEY")
MAIL_FROM = os.getenv("MAIL_FROM")  # the sender email you verified in Brevo
LIVE_MAIL = bool(BREVO_KEY and MAIL_FROM)

def norm_email(e: str) -> str:
    e = (e or "").strip().lower()
    if len(e) > 254 or not EMAIL_RE.match(e):
        raise HTTPException(400, "Enter a valid email address")
    return e

def hash_code(email: str, code: str) -> str:
    return hashlib.sha256(f"{SECRET}:{email}:{code}".encode()).hexdigest()

def send_email_otp(email: str, code: str):
    html = (f"<p>Your Tiffin login code is:</p>"
            f"<p style='font-size:30px;font-weight:bold;letter-spacing:5px'>{code}</p>"
            f"<p>It expires in 10 minutes. If you did not ask for it, ignore this email.</p>")
    try:
        r = requests.post("https://api.brevo.com/v3/smtp/email", timeout=10,
                          headers={"api-key": BREVO_KEY, "accept": "application/json"},
                          json={"sender": {"name": "Tiffin", "email": MAIL_FROM}, "to": [{"email": email}],
                                "subject": f"{code} is your Tiffin login code", "htmlContent": html})
    except requests.RequestException as e:
        print("Brevo error:", e)
        raise HTTPException(502, "Could not send the email. Please try again in a minute.")
    if r.status_code not in (200, 201):
        print("Brevo failed:", r.status_code, r.text)
        raise HTTPException(502, "Could not send the email. Please try again in a minute.")


# ---------- auth (email OTP) ----------
class EmailIn(BaseModel):
    email: str

class VerifyIn(BaseModel):
    email: str
    code: str

@app.post("/auth/send-otp")
def send_otp(body: EmailIn, db: Session = Depends(get_db)):
    email = norm_email(body.email)
    now = time.time()
    db.query(Otp).filter(Otp.created < now - 86400).delete()
    recent = db.query(Otp).filter(Otp.email == email, Otp.created > now - 3600).order_by(Otp.id.desc()).all()
    if recent and now - recent[0].created < 30:
        raise HTTPException(429, "Wait 30 seconds before asking for a new code")
    if len(recent) >= 5:
        raise HTTPException(429, "Too many requests. Try again in an hour")
    code = f"{secrets.randbelow(1000000):06d}"
    if LIVE_MAIL:
        send_email_otp(email, code)
    else:
        print(f"[DEV] OTP for {email}: {code}")
    db.add(Otp(email=email, code_hash=hash_code(email, code), attempts=0, expires=now + 600, created=now))
    db.commit()
    return {"ok": True, "dev_otp": code if (DEV_OTP and not LIVE_MAIL) else None}

@app.post("/auth/verify-otp")
def verify_otp(body: VerifyIn, db: Session = Depends(get_db)):
    email = norm_email(body.email)
    otp = db.query(Otp).filter(Otp.email == email).order_by(Otp.id.desc()).first()
    if not otp or otp.expires < time.time() or otp.attempts >= 5:
        raise HTTPException(400, "Code expired. Please ask for a new one")
    if not hmac.compare_digest(otp.code_hash, hash_code(email, body.code.strip())):
        otp.attempts += 1
        db.commit()
        raise HTTPException(400, "Wrong code")
    otp.expires = 0  # one-time use
    user = db.query(User).filter(User.email == email).first()
    if not user:
        user = User(email=email)
        db.add(user)
    db.commit()
    token = jwt.encode({"sub": str(user.id), "exp": dt.datetime.utcnow() + dt.timedelta(days=30)}, SECRET, "HS256")
    return {"token": token, "user": user_out(user)}

def user_out(u): return {"id": u.id, "email": u.email, "name": u.name, "phone": u.phone, "address": u.address}

class ProfileIn(BaseModel):
    name: str = ""
    phone: str = ""
    address: str = ""

@app.get("/me")
def me(u: User = Depends(current_user)): return user_out(u)

@app.put("/me")
def update_me(body: ProfileIn, u: User = Depends(current_user), db: Session = Depends(get_db)):
    u.name, u.phone, u.address = body.name.strip(), body.phone.strip(), body.address.strip()
    db.commit()
    return user_out(u)


# ---------- providers & menu ----------
def item_out(i): return {"id": i.id, "meal_type": i.meal_type, "name": i.name, "description": i.description, "price": i.price}

def provider_out(p, full=False):
    prices = [i.price for i in p.items]
    d = {"id": p.id, "name": p.name, "area": p.area, "description": p.description, "rating": p.rating,
         "min_price": min(prices) if prices else None, "meals": sorted({i.meal_type for i in p.items})}
    if full: d["items"] = [item_out(i) for i in p.items]
    return d

@app.get("/providers")
def list_providers(q: str = "", db: Session = Depends(get_db)):
    rows = db.query(Provider).all()
    q = q.lower().strip()
    return [provider_out(p) for p in rows if p.items and (not q or q in p.name.lower() or q in p.area.lower())]

@app.get("/providers/{pid}")
def get_provider(pid: int, db: Session = Depends(get_db)):
    p = db.get(Provider, pid)
    if not p: raise HTTPException(404, "Tiffin provider not found")
    return provider_out(p, full=True)

class ProviderIn(BaseModel):
    name: str
    area: str
    description: str = ""

class ItemIn(BaseModel):
    meal_type: str
    name: str
    description: str = ""
    price: float

@app.get("/me/provider")
def my_provider(u: User = Depends(current_user), db: Session = Depends(get_db)):
    p = db.query(Provider).filter(Provider.owner_id == u.id).first()
    return provider_out(p, full=True) if p else None

@app.post("/providers")
def create_provider(body: ProviderIn, u: User = Depends(current_user), db: Session = Depends(get_db)):
    if db.query(Provider).filter(Provider.owner_id == u.id).first():
        raise HTTPException(400, "You already have a kitchen")
    p = Provider(owner_id=u.id, name=body.name.strip(), area=body.area.strip(), description=body.description.strip())
    db.add(p); db.commit()
    return provider_out(p, full=True)

@app.post("/providers/{pid}/menu")
def add_item(pid: int, body: ItemIn, u: User = Depends(current_user), db: Session = Depends(get_db)):
    p = db.get(Provider, pid)
    if not p or p.owner_id != u.id: raise HTTPException(403, "Not your kitchen")
    if body.meal_type not in ("lunch", "dinner") or body.price <= 0:
        raise HTTPException(400, "Choose lunch or dinner and enter a price above 0")
    db.add(MenuItem(provider_id=pid, meal_type=body.meal_type, name=body.name.strip(),
                    description=body.description.strip(), price=body.price))
    db.commit()
    return provider_out(db.get(Provider, pid), full=True)

@app.delete("/menu/{iid}")
def delete_item(iid: int, u: User = Depends(current_user), db: Session = Depends(get_db)):
    i = db.get(MenuItem, iid)
    p = db.get(Provider, i.provider_id) if i else None
    if not p or p.owner_id != u.id: raise HTTPException(403, "Not your item")
    db.delete(i); db.commit()
    return {"ok": True}


# ---------- orders ----------
class Line(BaseModel):
    item_id: int
    qty: int

class OrderIn(BaseModel):
    items: List[Line]
    address: str
    phone: str

def order_out(o):
    return {"id": o.id, "provider": o.provider.name, "total": o.total, "status": o.status,
            "address": o.address, "phone": o.phone, "created": o.created.isoformat() + "Z",
            "items": [{"name": i.name, "meal_type": i.meal_type, "price": i.price, "qty": i.qty} for i in o.items]}

@app.post("/orders")
def place_order(body: OrderIn, u: User = Depends(current_user), db: Session = Depends(get_db)):
    if not body.items or not body.address.strip():
        raise HTTPException(400, "Add items and a delivery address")
    phone = re.sub(r"\D", "", body.phone)[-10:]
    if len(phone) != 10:
        raise HTTPException(400, "Enter a 10-digit mobile number so the kitchen can call you")
    rows = [(db.get(MenuItem, l.item_id), l.qty) for l in body.items]
    if any(i is None or q < 1 or q > 20 for i, q in rows):
        raise HTTPException(400, "Some items are no longer available")
    if len({i.provider_id for i, _ in rows}) != 1:
        raise HTTPException(400, "One order can have items from one kitchen only")
    o = Order(user_id=u.id, provider_id=rows[0][0].provider_id, address=body.address.strip(), phone=phone,
              total=sum(i.price * q for i, q in rows))  # price always taken from DB, not the browser
    o.items = [OrderItem(name=i.name, meal_type=i.meal_type, price=i.price, qty=q) for i, q in rows]
    db.add(o)
    if not u.address: u.address = o.address
    if not u.phone: u.phone = phone
    db.commit()
    return order_out(o)

@app.get("/orders")
def my_orders(u: User = Depends(current_user), db: Session = Depends(get_db)):
    return [order_out(o) for o in db.query(Order).filter(Order.user_id == u.id).order_by(Order.id.desc()).all()]

@app.get("/me/provider/orders")
def kitchen_orders(u: User = Depends(current_user), db: Session = Depends(get_db)):
    p = db.query(Provider).filter(Provider.owner_id == u.id).first()
    if not p: return []
    return [order_out(o) for o in db.query(Order).filter(Order.provider_id == p.id).order_by(Order.id.desc()).all()]

class StatusIn(BaseModel):
    status: str

@app.put("/orders/{oid}/status")
def set_status(oid: int, body: StatusIn, u: User = Depends(current_user), db: Session = Depends(get_db)):
    o = db.get(Order, oid)
    if not o or o.provider.owner_id != u.id: raise HTTPException(403, "Not your order")
    if body.status not in ("accepted", "delivered", "cancelled"): raise HTTPException(400, "Invalid status")
    o.status = body.status; db.commit()
    return order_out(o)


# ---------- demo data ----------
def seed():
    db = SessionLocal()
    if db.query(Provider).count() == 0:
        demo = [
            ("Maa Ki Rasoi", "Kanke, Ranchi", "Simple ghar jaisa khana, less oil.", 4.6,
             [("lunch", "Dal, 4 roti, sabzi, rice", 70), ("dinner", "Roti, sabzi, dal fry", 60)]),
            ("Bihari Tiffin Centre", "Morabadi, Ranchi", "Litti-chokha days on weekends.", 4.4,
             [("lunch", "Rice, dal, 2 sabzi, salad", 80), ("dinner", "Paneer sabzi, 4 roti, rice", 100)]),
            ("Student Tiffin Hub", "Bariatu, Ranchi", "Budget meals for hostel students.", 4.1,
             [("lunch", "Rice, dal, sabzi", 55), ("dinner", "5 roti, sabzi, dal", 55)]),
        ]
        for n, a, d, r, items in demo:
            p = Provider(name=n, area=a, description=d, rating=r)
            p.items = [MenuItem(meal_type=m, name=x, price=pr) for m, x, pr in items]
            db.add(p)
        db.commit()
    db.close()
seed()
