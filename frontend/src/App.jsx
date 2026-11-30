import { useState, useEffect, createContext, useContext } from "react";
import { Routes, Route, Link, useNavigate, useParams } from "react-router-dom";
import { api, auth } from "./api";

const Cart = createContext();
const useCart = () => useContext(Cart);
const rupee = (n) => "₹" + Number(n).toFixed(0);

function CartProvider({ children }) {
  const [cart, setCart] = useState(() => JSON.parse(localStorage.getItem("cart") || "null") || { provider: null, lines: [] });
  useEffect(() => localStorage.setItem("cart", JSON.stringify(cart)), [cart]);
  const change = (provider, item, delta) => setCart((c) => {
    let lines = c.provider && c.provider.id !== provider.id ? [] : c.lines;
    const found = lines.find((l) => l.id === item.id);
    lines = found ? lines.map((l) => (l.id === item.id ? { ...l, qty: l.qty + delta } : l))
                  : [...lines, { id: item.id, name: item.name, meal_type: item.meal_type, price: item.price, qty: delta }];
    lines = lines.filter((l) => l.qty > 0);
    return { provider: lines.length ? { id: provider.id, name: provider.name } : null, lines };
  });
  const clear = () => setCart({ provider: null, lines: [] });
  const count = cart.lines.reduce((s, l) => s + l.qty, 0);
  const total = cart.lines.reduce((s, l) => s + l.qty * l.price, 0);
  return <Cart.Provider value={{ cart, change, clear, count, total }}>{children}</Cart.Provider>;
}

function Header() {
  const { count } = useCart();
  const nav = useNavigate();
  const logged = !!auth.token;
  return (
    <header className="bar">
      <Link to="/" className="logo">
  <img src="/tiffin-logo.png" alt="Tiffin Logo" />
</Link>
      <nav>
        {logged && <Link to="/orders">My orders</Link>}
        {logged && <Link to="/kitchen">My kitchen</Link>}
        <Link to="/cart" className="cartlink">Cart{count > 0 && <b>{count}</b>}</Link>
        {logged ? <button className="ghost" onClick={() => { auth.clear(); nav("/"); }}>Log out</button>
                : <Link to="/login">Log in</Link>}
      </nav>
    </header>
  );
}

function Home() {
  const [list, setList] = useState(null);
  const [q, setQ] = useState("");
  const [err, setErr] = useState("");
  useEffect(() => {
    const t = setTimeout(() => api("/providers?q=" + encodeURIComponent(q)).then(setList).catch((e) => setErr(e.message)), 250);
    return () => clearTimeout(t);
  }, [q]);
  return (
    <main>
      <section className="hero">
        <h1>Ghar ka khana,<br />every day, at your door.</h1>
        <p>Pick a tiffin kitchen near you. Order lunch or dinner in a minute.</p>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by kitchen or area" />
      </section>
      {err && <p className="err">{err}. Is the backend running?</p>}
      {!list && !err && <p className="muted">Loading kitchens…</p>}
      {list && list.length === 0 && <p className="muted">No kitchens match that search. Try another area.</p>}
      <div className="grid">
        {list && list.map((p) => (
          <Link key={p.id} to={"/p/" + p.id} className="card">
            <div className="row"><h3>{p.name}</h3><span className="rate">{p.rating.toFixed(1)}</span></div>
            <p className="muted">{p.area}</p>
            <p>{p.description}</p>
            <p className="meta">{p.meals.join(" and ")} · from {rupee(p.min_price)}</p>
          </Link>
        ))}
      </div>
    </main>
  );
}

function Provider() {
  const { id } = useParams();
  const [p, setP] = useState(null);
  const [meal, setMeal] = useState("lunch");
  const { cart, change, count, total } = useCart();
  useEffect(() => { api("/providers/" + id).then((d) => { setP(d); if (!d.meals.includes("lunch")) setMeal("dinner"); }); }, [id]);
  if (!p) return <main><p className="muted">Loading…</p></main>;
  const qty = (iid) => (cart.lines.find((l) => l.id === iid) || {}).qty || 0;
  const items = p.items.filter((i) => i.meal_type === meal);
  return (
    <main>
      <Link to="/" className="back">All kitchens</Link>
      <h2>{p.name}</h2>
      <p className="muted">{p.area} · {p.rating.toFixed(1)} rating</p>
      <p>{p.description}</p>
      <div className="tabs" role="tablist">
        {["lunch", "dinner"].map((m) => (
          <button key={m} role="tab" aria-selected={meal === m} className={meal === m ? "on" : ""} onClick={() => setMeal(m)}>{m === "lunch" ? "Lunch" : "Dinner"}</button>
        ))}
      </div>
      {items.length === 0 && <p className="muted">This kitchen has no {meal} plan yet.</p>}
      {items.map((i) => (
        <div className="item" key={i.id}>
          <div><h4>{i.name}</h4>{i.description && <p className="muted">{i.description}</p>}<b>{rupee(i.price)}</b></div>
          {qty(i.id) === 0 ? <button onClick={() => change(p, i, 1)}>Add to cart</button> : (
            <div className="step"><button onClick={() => change(p, i, -1)} aria-label="Remove one">−</button><span>{qty(i.id)}</span><button onClick={() => change(p, i, 1)} aria-label="Add one">+</button></div>
          )}
        </div>
      ))}
      {count > 0 && <Link to="/cart" className="sticky">{count} item{count > 1 ? "s" : ""} · {rupee(total)} · View cart</Link>}
    </main>
  );
}

function CartPage() {
  const { cart, change, clear, total } = useCart();
  const [address, setAddress] = useState("");
  const [phone, setPhone] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const nav = useNavigate();
  useEffect(() => { if (auth.token) api("/me").then((u) => { setAddress(u.address || ""); setPhone(u.phone || ""); }).catch(() => {}); }, []);
  if (!cart.lines.length) return <main><h2>Your cart is empty</h2><Link to="/">Find a tiffin kitchen</Link></main>;
  const place = async () => {
    if (!auth.token) return nav("/login?next=/cart");
    setBusy(true); setErr("");
    try {
      await api("/orders", { method: "POST", body: { address, phone, items: cart.lines.map((l) => ({ item_id: l.id, qty: l.qty })) } });
      clear(); nav("/orders");
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <main>
      <h2>Your cart</h2>
      <p className="muted">From {cart.provider.name}</p>
      {cart.lines.map((l) => (
        <div className="item" key={l.id}>
          <div><h4>{l.name}</h4><p className="muted">{l.meal_type}</p></div>
          <div className="step"><button onClick={() => change(cart.provider, l, -1)}>−</button><span>{l.qty}</span><button onClick={() => change(cart.provider, l, 1)}>+</button></div>
          <b>{rupee(l.price * l.qty)}</b>
        </div>
      ))}
      <label>Mobile number (the kitchen may call you)<input inputMode="numeric" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="10-digit number" /></label>
      <label>Delivery address<textarea rows="3" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Room / flat no, street, landmark" /></label>
      <p className="total">Total {rupee(total)} · pay cash on delivery</p>
      {err && <p className="err">{err}</p>}
      <button disabled={busy || (!!auth.token && (!address.trim() || phone.replace(/\D/g, "").length < 10))} onClick={place}>{auth.token ? "Place order" : "Log in to place order"}</button>
    </main>
  );
}

function Login() {
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [hint, setHint] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const nav = useNavigate();
  const next = new URLSearchParams(location.search).get("next") || "/";
  const send = async () => {
    setErr(""); setBusy(true);
    try { const r = await api("/auth/send-otp", { method: "POST", body: { email } }); setSent(true); setHint(r.dev_otp || ""); }
    catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  const verify = async () => {
    setErr(""); setBusy(true);
    try { const r = await api("/auth/verify-otp", { method: "POST", body: { email, code } }); auth.set(r.token); nav(next); }
    catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <main className="narrow">
      <h2>Log in with your email</h2>
      <label>Email<input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" disabled={sent} /></label>
      {!sent ? <button disabled={busy || !email} onClick={send}>Send code</button> : (
        <>
          <p className="muted">We sent a 6-digit code to {email}. Check your spam folder if you can't see it.</p>
          {hint && <p className="hint">Test mode: your code is {hint}</p>}
          <label>Code<input inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} placeholder="6-digit code" /></label>
          <button disabled={busy || code.length < 6} onClick={verify}>Verify and continue</button>
          <div className="row2">
            <button className="ghost" disabled={busy} onClick={send}>Resend code</button>
            <button className="ghost" onClick={() => { setSent(false); setCode(""); setErr(""); }}>Change email</button>
          </div>
        </>
      )}
      {err && <p className="err">{err}</p>}
    </main>
  );
}

function Orders() {
  const [list, setList] = useState(null);
  const nav = useNavigate();
  useEffect(() => { if (!auth.token) return nav("/login?next=/orders"); api("/orders").then(setList).catch(() => nav("/login")); }, []);
  if (!list) return <main><p className="muted">Loading…</p></main>;
  return (
    <main>
      <h2>My orders</h2>
      {list.length === 0 && <p className="muted">No orders yet. <Link to="/">Order your first tiffin</Link></p>}
      {list.map((o) => (
        <div className="card flat" key={o.id}>
          <div className="row"><h3>{o.provider}</h3><span className={"status " + o.status}>{o.status}</span></div>
          {o.items.map((i, k) => <p key={k}>{i.qty} × {i.name} ({i.meal_type})</p>)}
          <p className="meta">{rupee(o.total)} · {new Date(o.created).toLocaleString()}</p>
        </div>
      ))}
    </main>
  );
}

function Kitchen() {
  const nav = useNavigate();
  const [p, setP] = useState(undefined);
  const [orders, setOrders] = useState([]);
  const [f, setF] = useState({ name: "", area: "", description: "" });
  const [it, setIt] = useState({ meal_type: "lunch", name: "", description: "", price: "" });
  const [err, setErr] = useState("");
  const load = () => api("/me/provider").then((d) => { setP(d); if (d) api("/me/provider/orders").then(setOrders); }).catch(() => nav("/login?next=/kitchen"));
  useEffect(() => { if (!auth.token) return nav("/login?next=/kitchen"); load(); }, []);
  const run = async (fn) => { setErr(""); try { await fn(); await load(); } catch (e) { setErr(e.message); } };
  if (p === undefined) return <main><p className="muted">Loading…</p></main>;
  if (p === null) return (
    <main className="narrow">
      <h2>Start your tiffin kitchen</h2>
      <label>Kitchen name<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
      <label>Area<input value={f.area} onChange={(e) => setF({ ...f, area: e.target.value })} placeholder="Locality, city" /></label>
      <label>About<textarea rows="3" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></label>
      {err && <p className="err">{err}</p>}
      <button disabled={!f.name || !f.area} onClick={() => run(() => api("/providers", { method: "POST", body: f }))}>Create kitchen</button>
    </main>
  );
  return (
    <main>
      <h2>{p.name}</h2>
      <h3>Add a meal</h3>
      <div className="form">
        <select value={it.meal_type} onChange={(e) => setIt({ ...it, meal_type: e.target.value })}><option value="lunch">Lunch</option><option value="dinner">Dinner</option></select>
        <input placeholder="Meal name" value={it.name} onChange={(e) => setIt({ ...it, name: e.target.value })} />
        <input placeholder="Price (₹)" inputMode="numeric" value={it.price} onChange={(e) => setIt({ ...it, price: e.target.value })} />
        <button disabled={!it.name || !it.price} onClick={() => run(async () => { await api(`/providers/${p.id}/menu`, { method: "POST", body: { ...it, price: Number(it.price) } }); setIt({ ...it, name: "", price: "" }); })}>Add meal</button>
      </div>
      {err && <p className="err">{err}</p>}
      {p.items.map((i) => (
        <div className="item" key={i.id}><div><h4>{i.name}</h4><p className="muted">{i.meal_type} · {rupee(i.price)}</p></div>
          <button className="ghost" onClick={() => run(() => api("/menu/" + i.id, { method: "DELETE" }))}>Remove</button></div>
      ))}
      <h3>Incoming orders</h3>
      {orders.length === 0 && <p className="muted">No orders yet.</p>}
      {orders.map((o) => (
        <div className="card flat" key={o.id}>
          <div className="row"><h4>Order #{o.id} · {rupee(o.total)}</h4><span className={"status " + o.status}>{o.status}</span></div>
          {o.items.map((i, k) => <p key={k}>{i.qty} × {i.name} ({i.meal_type})</p>)}
          <p className="muted">{o.phone} · {o.address}</p>
          <div className="row2">
            {o.status === "placed" && <button onClick={() => run(() => api(`/orders/${o.id}/status`, { method: "PUT", body: { status: "accepted" } }))}>Accept</button>}
            {o.status === "accepted" && <button onClick={() => run(() => api(`/orders/${o.id}/status`, { method: "PUT", body: { status: "delivered" } }))}>Mark delivered</button>}
            {(o.status === "placed" || o.status === "accepted") && <button className="ghost" onClick={() => run(() => api(`/orders/${o.id}/status`, { method: "PUT", body: { status: "cancelled" } }))}>Cancel</button>}
          </div>
        </div>
      ))}
    </main>
  );
}

export default function App() {
  return (
    <CartProvider>
      <Header />
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/p/:id" element={<Provider />} />
        <Route path="/cart" element={<CartPage />} />
        <Route path="/login" element={<Login />} />
        <Route path="/orders" element={<Orders />} />
        <Route path="/kitchen" element={<Kitchen />} />
      </Routes>
    </CartProvider>
  );
}
