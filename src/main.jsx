import React, { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { calculateShares } from "./calculate.js";
import { createWorker } from "tesseract.js";
import { parseReceiptText } from "./receipt.js";
import { ownerId, recordSuccessfulScan, scanStatsConfigured, supabase } from "./scanStats.js";
import "./style.css";

const palette = [
  "#f1c8b8",
  "#f2c6ad",
  "#dfd2dc",
  "#f2d891",
  "#ecd0c3",
  "#efc6d5",
  "#e7c3b4",
];
const initialItems = [];
const money = (n) =>
  new Intl.NumberFormat("en-CA", { style: "currency", currency: "CAD" }).format(
    n || 0
  );
function QuantitySplitPanel({ item, people, onChange }) {
  const units = item.unitAssignments || [],
    assigned = units.filter(
      (unit) => unit.length > 0 || people.length > 0
    ).length,
    remaining = Math.max(0, item.quantity - assigned);
  return (
    <div className="quantity-panel">
      <div className="quantity-panel-head">
        <b>Assign each {item.name}</b>
        <span>{remaining ? `${remaining} unassigned` : "All assigned"}</span>
      </div>
      {people.length ? (
        units.map((assignees, index) => (
          <div className="quantity-unit" key={index}>
            <div className="quantity-unit-label">
              <b>
                {index + 1} · {item.name}
              </b>
              <span>{money(Number(item.price) / item.quantity)}</span>
            </div>
            <div className="quantity-choices">
              {people.map((person) => (
                <button
                  key={person.id}
                  className={`quantity-choice ${
                    (
                      assignees.length
                        ? assignees.includes(person.id)
                        : people.length > 0
                    )
                      ? "selected"
                      : ""
                  }`}
                  aria-pressed={
                    assignees.length
                      ? assignees.includes(person.id)
                      : people.length > 0
                  }
                  onClick={() => onChange(item.id, index, person.id)}
                >
                  {person.name}
                </button>
              ))}
            </div>
          </div>
        ))
      ) : (
        <p className="quantity-empty">
          Add people at the table before assigning units.
        </p>
      )}
    </div>
  );
}
function App() {
  const [people, setPeople] = useState([]),
    [items, setItems] = useState(initialItems),
    [mode, setMode] = useState("items"),
    [taxEnabled, setTaxEnabled] = useState(true),
    [addOpen, setAddOpen] = useState(false),
    [newName, setNewName] = useState(""),
    [newItem, setNewItem] = useState({ name: "", price: "" }),
    [scanOpen, setScanOpen] = useState(false),
    [scanPhoto, setScanPhoto] = useState(""),
    [scanStatus, setScanStatus] = useState(""),
    [scannedRows, setScannedRows] = useState([]),
    [quantitySplitId, setQuantitySplitId] = useState(null),
    [adminOpen, setAdminOpen] = useState(false),
    [adminEmail, setAdminEmail] = useState(""),
    [adminPassword, setAdminPassword] = useState(""),
    [adminNewPassword, setAdminNewPassword] = useState(""),
    [adminConfirmPassword, setAdminConfirmPassword] = useState(""),
    [adminView, setAdminView] = useState("login"),
    [adminUser, setAdminUser] = useState(null),
    [adminEvents, setAdminEvents] = useState([]),
    [adminError, setAdminError] = useState(""),
    [adminBusy, setAdminBusy] = useState(false);
  const cameraInput = useRef(null),
    photoInput = useRef(null);
  useEffect(
    () => () => {
      if (scanPhoto) URL.revokeObjectURL(scanPhoto);
    },
    [scanPhoto]
  );
  useEffect(() => {
    if (!supabase) return undefined;
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "PASSWORD_RECOVERY") {
        setAdminOpen(true);
        setAdminError("");
        if (session?.user?.id === ownerId) {
          setAdminUser(session.user);
          setAdminView("new-password");
        } else {
          setAdminView("login");
          setAdminError("This password reset link is not for the configured owner account.");
        }
      }
    });
    return () => subscription.unsubscribe();
  }, []);
  const subtotal = items.reduce((a, i) => a + Number(i.price || 0), 0);
  const taxRate = taxEnabled ? 13 : 0;
  const totals = useMemo(
    () =>
      calculateShares(
        items,
        people.map((p) => p.id),
        mode,
        taxRate
      ),
    [people, items, mode, taxRate]
  );
  const subtotalCents = Math.round(subtotal * 100),
    total = (subtotalCents + Math.round((subtotalCents * taxRate) / 100)) / 100;
  function toggle(id, pid) {
    setItems((current) =>
      current.map((item) => {
        if (item.id !== id) return item;
        const selected = item.people.length
          ? item.people
          : people.map((person) => person.id);
        return {
          ...item,
          people: selected.includes(pid)
            ? selected.filter((personId) => personId !== pid)
            : [...selected, pid],
        };
      })
    );
  }
  function addPerson(e) {
    e.preventDefault();
    if (!newName.trim()) return;
    const id = Date.now();
    setPeople((current) => [
      ...current,
      {
        id,
        name: newName.trim(),
        color: palette[current.length % palette.length],
      },
    ]);
    setItems((current) =>
      current.map((item) => ({
        ...item,
        people: item.people.length
          ? item.people.includes(id)
            ? item.people
            : [...item.people, id]
          : [...people.map((person) => person.id), id],
      }))
    );
    setNewName("");
    setAddOpen(false);
  }
  function removePerson(id) {
    setPeople((current) => current.filter((person) => person.id !== id));
    setItems((current) =>
      current.map((item) => ({
        ...item,
        people: item.people.filter((personId) => personId !== id),
        allocations: item.allocations
          ? Object.fromEntries(
              Object.entries(item.allocations).filter(
                ([personId]) => Number(personId) !== id
              )
            )
          : undefined,
        unitAssignments: item.unitAssignments?.map((unit) =>
          unit.filter((personId) => personId !== id)
        ),
      }))
    );
  }
  function addItem(e) {
    e.preventDefault();
    if (!newItem.name.trim() || !Number(newItem.price)) return;
    setItems([
      ...items,
      {
        id: Date.now(),
        name: newItem.name.trim(),
        category: "Added",
        price: Number(newItem.price),
        people: people.map((p) => p.id),
        icon: "✨",
      },
    ]);
    setNewItem({ name: "", price: "" });
  }
  function openQuantitySplit(item) {
    setQuantitySplitId((current) => (current === item.id ? null : item.id));
    if (item.unitAssignments) return;
    const selected = item.people.length
      ? item.people
      : people.map((person) => person.id);
    setItems((current) =>
      current.map((row) => {
        if (row.id !== item.id) return row;
        const unitAssignments = Array.from(
          { length: row.quantity },
          (_, index) =>
            selected.length ? [selected[index % selected.length]] : []
        );
        return { ...row, unitAssignments };
      })
    );
  }
  function changeQuantity(itemId, unitIndex, personId) {
    setItems((current) =>
      current.map((item) => {
        if (item.id !== itemId) return item;
        const unitAssignments = (
            item.unitAssignments ||
            Array.from({ length: item.quantity }, () => [])
          ).map((unit) => [...unit]),
          currentAssignees = unitAssignments[unitIndex] || [],
          assignees = currentAssignees.length
            ? currentAssignees
            : people.map((person) => person.id);
        unitAssignments[unitIndex] = assignees.includes(personId)
          ? assignees.filter((id) => id !== personId)
          : [...assignees, personId];
        return { ...item, unitAssignments };
      })
    );
  }
  async function scanReceipt(file) {
    if (!file) return;
    setScanPhoto(URL.createObjectURL(file));
    setScanStatus("Reading the receipt…");
    setScannedRows([]);
    try {
      const worker = await createWorker("eng");
      try {
        const result = await worker.recognize(file, {}, { blocks: true });
        const rows = parseReceiptText(result.data.text, result.data.blocks);
        setScannedRows(rows);
        if (rows.length) {
          // Analytics must never prevent receipt review from working.
          recordSuccessfulScan().catch(() => {});
        }
        setScanStatus(
          rows.length
            ? `Found ${rows.length} possible item${
                rows.length === 1 ? "" : "s"
              }. Review and edit before adding.`
            : "No item prices found. Try a sharper photo or add items manually."
        );
      } finally {
        await worker.terminate();
      }
    } catch {
      setScanStatus(
        "Could not read that photo. Try another image or add items manually."
      );
    }
  }
  function addScannedItems() {
    const additions = scannedRows
      .filter((row) => row.include && row.name.trim() && Number(row.price) > 0)
      .map((row) => ({
        id: Date.now() + Math.random(),
        name: row.name.trim(),
        category: "Receipt",
        price: Number(row.price),
        quantity: Math.max(1, Math.floor(Number(row.quantity || 1))),
        people: people.map((person) => person.id),
        icon: "🧾",
      }));
    setItems((current) => [...current, ...additions]);
    setScanOpen(false);
    setScanPhoto("");
    setScannedRows([]);
    setScanStatus("");
  }
  async function loadAdminEvents(user) {
    if (!supabase || user?.id !== ownerId) return;
    const { data, error } = await supabase
      .from("scan_events")
      .select("created_at")
      .order("created_at", { ascending: false });
    if (error) throw error;
    setAdminEvents(data || []);
  }
  async function signInAdmin(event) {
    event.preventDefault();
    if (!supabase || !ownerId) return;
    setAdminBusy(true);
    setAdminError("");
    const { data, error } = await supabase.auth.signInWithPassword({
      email: adminEmail,
      password: adminPassword,
    });
    setAdminBusy(false);
    if (error || data.user?.id !== ownerId) {
      if (data.user?.id !== ownerId) await supabase.auth.signOut();
      setAdminError(error ? "Sign-in failed. Check your email and password." : "This account is not allowed to view scan stats.");
      return;
    }
    setAdminUser(data.user);
    setAdminView("dashboard");
    setAdminPassword("");
    try {
      await loadAdminEvents(data.user);
    } catch {
      setAdminError("Could not load scan stats. Check the Supabase setup.");
    }
  }
  async function requestAdminPasswordReset(event) {
    event.preventDefault();
    if (!supabase) return;
    setAdminBusy(true);
    setAdminError("");
    const { error } = await supabase.auth.resetPasswordForEmail(adminEmail, {
      redirectTo: window.location.origin,
    });
    setAdminBusy(false);
    if (error) {
      const reason = (error.message || "").toLowerCase();
      if (reason.includes("redirect") || reason.includes("url")) {
        setAdminError(`Supabase rejected the return address: ${error.message}`);
      } else if (reason.includes("rate limit") || error.status === 429) {
        setAdminError("Supabase has temporarily limited reset emails. Wait an hour before trying again.");
      } else if (reason.includes("not authorized") || reason.includes("authorized")) {
        setAdminError("Supabase’s built-in email sender only emails project team members. Use an organization member email or configure custom SMTP.");
      } else {
        setAdminError(error.message || "Supabase could not send the reset email. Check the Auth logs in your project.");
      }
      return;
    }
    setAdminView("email-sent");
  }
  async function updateAdminPassword(event) {
    event.preventDefault();
    setAdminError("");
    if (adminNewPassword !== adminConfirmPassword) {
      setAdminError("Those passwords don’t match.");
      return;
    }
    if (!supabase || !adminUser || adminUser.id !== ownerId) {
      setAdminError("Your owner reset session is missing. Request a fresh reset email.");
      return;
    }
    setAdminBusy(true);
    const { data, error } = await supabase.auth.updateUser({ password: adminNewPassword });
    setAdminBusy(false);
    if (error) {
      setAdminError(error.message || "Could not update the password. Try a stronger password.");
      return;
    }
    setAdminNewPassword("");
    setAdminConfirmPassword("");
    setAdminUser(data.user);
    setAdminView("dashboard");
    try {
      await loadAdminEvents(data.user);
    } catch {
      setAdminError("Password changed, but scan stats could not be loaded.");
    }
  }
  async function signOutAdmin() {
    if (supabase) await supabase.auth.signOut();
    setAdminUser(null);
    setAdminEvents([]);
    setAdminView("login");
    setAdminError("");
  }
  const scansByMonth = adminEvents.reduce((groups, event) => {
    const month = new Intl.DateTimeFormat("en-CA", { month: "long", year: "numeric" }).format(new Date(event.created_at));
    groups[month] = (groups[month] || 0) + 1;
    return groups;
  }, {});
  return (
    <div className="app">
      <header className="topbar">
        <a className="brand" href="#">
          <span className="brand-mark">
            <i></i>
            <i></i>
            <i></i>
          </span>
          Bill Splitter<span className="brand-dot">.</span>
        </a>
        <div className="top-right">
          <span className="saved">
            <span /> All changes saved
          </span>
          <button className="avatar">J</button>
        </div>
      </header>
      <main>
        <div className="page-heading">
          <div>
            <h1>
              Split the bill.
              <br />
            </h1>
            <p className="intro">
              A lovely dinner deserves an even lovelier ending. Let’s make the
              math easy.
            </p>
          </div>
        </div>
        <div className="layout">
          <section className="main-column">
            <div className="restaurant card">
              <div className="restaurant-image">
                <span className="restaurant-icon">🍷</span>
                <span className="image-label">A VERY GOOD DINNER</span>
              </div>
              <div className="restaurant-info">
                <div>
                  <div className="restaurant-title">
                    Dinner at Luna <span className="verified">✦</span>
                  </div>
                </div>
                <button className="dots" aria-label="More options">
                  ···
                </button>
              </div>
            </div>
            <div className="section-head">
              <div>
                <h2>The table</h2>
                <span className="muted">Who’s in for dinner?</span>
              </div>
              <button
                className="text-button"
                onClick={() => setAddOpen(!addOpen)}
              >
                ＋ Add someone
              </button>
            </div>
            {addOpen && (
              <form className="add-person" onSubmit={addPerson}>
                <input
                  autoFocus
                  placeholder="Their name"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                />
                <button className="small-primary">Add</button>
              </form>
            )}
            <div className="people-row">
              {people.length ? (
                people.map((p, k) => (
                  <div className="person" key={p.id}>
                    <div
                      className="person-avatar"
                      style={{ background: p.color }}
                    >
                      {p.name[0].toUpperCase()}
                      <span className="online">{k === 0 ? "✓" : ""}</span>
                    </div>
                    <span>{p.name}</span>
                    <button
                      className="remove-person"
                      title={`Remove ${p.name}`}
                      aria-label={`Remove ${p.name}`}
                      onClick={() => removePerson(p.id)}
                    >
                      ×
                    </button>
                    {k === 0 && <small>YOU</small>}
                  </div>
                ))
              ) : (
                <div className="empty-people">
                  No one added yet. Add everyone at the table to split the bill.
                </div>
              )}
              <button
                className="add-person-circle"
                aria-label="Add someone"
                onClick={() => setAddOpen(!addOpen)}
              >
                ＋
              </button>
            </div>
            <div className="section-head items-head">
              <div>
                <h2>
                  What we ordered{" "}
                  <span className="item-count">{items.length}</span>
                </h2>
                <span className="muted">
                  Tap a person to assign their share
                </span>
              </div>
              <div className="items-actions">
                <span className="currency-label">CAD</span>
                <button
                  className="scan-button"
                  onClick={() => setScanOpen(true)}
                >
                  ▧ Scan a bill
                </button>
              </div>
            </div>
            <div className="items card">
              {items.length ? (
                items.map((item, idx) => (
                  <React.Fragment key={item.id}>
                    <div className="item-row">
                      <div
                        className="dish-icon"
                        style={{
                          background: [
                            "#fff0ea",
                            "#fbefe8",
                            "#f4eff2",
                            "#fbf4e3",
                          ][idx % 4],
                        }}
                      >
                        {item.icon}
                      </div>
                      <div className="dish-details">
                        <b>
                          {item.quantity > 1
                            ? `${item.quantity}× ${item.name}`
                            : item.name}
                        </b>
                        <span>{item.category}</span>
                      </div>
                      <div className="assignees">
                        {item.quantity > 1 ? (
                          <>
                            <div className="quantity-summary">
                              {people
                                .filter(
                                  (person) =>
                                    !item.unitAssignments?.length ||
                                    item.unitAssignments.some(
                                      (unit) => unit.length === 0
                                    ) ||
                                    item.unitAssignments.some((unit) =>
                                      unit.includes(person.id)
                                    )
                                )
                                .map((person) => (
                                  <span
                                    className="person-chip selected"
                                    title={person.name}
                                    aria-label={person.name}
                                    key={person.id}
                                    style={{ "--chip": person.color }}
                                  >
                                    {person.name[0].toUpperCase()}
                                  </span>
                                ))}
                            </div>
                            <button
                              className="split-quantity-button"
                              onClick={() => openQuantitySplit(item)}
                            >
                              {item.unitAssignments
                                ? "Edit split"
                                : "Split quantity"}
                            </button>
                          </>
                        ) : (
                          people.map((p) => {
                            const included =
                              item.people.length === 0 ||
                              item.people.includes(p.id);
                            return (
                              <button
                                title={`${included ? "Remove" : "Add"} ${
                                  p.name
                                }`}
                                key={p.id}
                                className={`person-chip ${
                                  included ? "selected" : ""
                                }`}
                                style={{ "--chip": p.color }}
                                onClick={() => toggle(item.id, p.id)}
                              >
                                {p.name[0].toUpperCase()}
                              </button>
                            );
                          })
                        )}
                      </div>
                      <b className="item-price">{money(Number(item.price))}</b>
                    </div>
                    {quantitySplitId === item.id && item.quantity > 1 && (
                      <QuantitySplitPanel
                        item={item}
                        people={people}
                        onChange={changeQuantity}
                      />
                    )}
                  </React.Fragment>
                ))
              ) : (
                <div className="empty-items">
                  No items yet. Scan the bill or add an item to get started.
                </div>
              )}
              <form className="add-item" onSubmit={addItem}>
                <div className="plus">＋</div>
                <input
                  aria-label="Item name"
                  placeholder="Add another item..."
                  value={newItem.name}
                  onChange={(e) =>
                    setNewItem({ ...newItem, name: e.target.value })
                  }
                />
                <div className="price-input">
                  <span>$</span>
                  <input
                    aria-label="Item price"
                    placeholder="0.00"
                    type="number"
                    min="0"
                    step="0.01"
                    value={newItem.price}
                    onChange={(e) =>
                      setNewItem({ ...newItem, price: e.target.value })
                    }
                  />
                </div>
                <button
                  type="submit"
                  aria-label="Add item"
                  className="add-submit"
                >
                  ↵
                </button>
              </form>
            </div>
            <div className="note">
              <span>✦</span>
              <div>
                <b>Shared dishes, handled thoughtfully.</b>
                <p>
                  Tap the little initials to choose who shared each plate. We’ll
                  split it evenly between them.
                </p>
              </div>
            </div>
          </section>
          <aside className="side-column">
            <div className="bill-card card">
              <div className="bill-title">
                <div>
                  <h2>The breakdown</h2>
                  <p>All the details, down to the cent.</p>
                </div>
                <span className="receipt-icon">▤</span>
              </div>
              <div className="mode-toggle">
                <button
                  className={mode === "items" ? "active" : ""}
                  onClick={() => setMode("items")}
                >
                  By item
                </button>
                <button
                  className={mode === "equal" ? "active" : ""}
                  onClick={() => setMode("equal")}
                >
                  Split equally
                </button>
              </div>
              <div className="bill-lines">
                <div>
                  <span>Subtotal</span>
                  <b>{money(subtotal)}</b>
                </div>
                <div className="adjust-line tax-line">
                  <div className="tax-label">
                    <span>
                      Ontario HST <span className="fixed-rate">13%</span>
                    </span>
                    <label className="tax-toggle">
                      <input
                        type="checkbox"
                        checked={!taxEnabled}
                        onChange={(e) => setTaxEnabled(!e.target.checked)}
                      />
                      <span>Remove tax</span>
                    </label>
                  </div>
                  <b>{money(taxEnabled ? (subtotal * 13) / 100 : 0)}</b>
                </div>
              </div>
              <div className="total-line">
                <span>Total bill</span>
                <b>{money(total)}</b>
              </div>
              <div className="each-title">
                <span>EVERYONE’S SHARE</span>
                <span>AMOUNT DUE</span>
              </div>
              <div className="shares">
                {people.map((p) => (
                  <div className="share-row" key={p.id}>
                    <div className="share-person">
                      <span
                        className="mini-avatar"
                        style={{ background: p.color }}
                      >
                        {p.name[0]}
                      </span>
                      <span>{p.name}</span>
                      {p.name === "You" && <small>YOU</small>}
                    </div>
                    <b>{money(totals[p.id]?.total)}</b>
                  </div>
                ))}
              </div>
            </div>
          </aside>
        </div>
        <footer>
          <span>
            Made for the moments after <b>♡</b>
          </span>
          <span>
            BILL SPLITTER <i>·</i> 2024
          </span>
          <button className="admin-link" type="button" onClick={() => { setAdminOpen(true); setAdminError(""); setAdminView(adminUser ? "dashboard" : "login"); }}>Owner stats</button>
        </footer>
      </main>
      {adminOpen && (
        <div className="admin-overlay" onClick={(event) => { if (event.target === event.currentTarget) setAdminOpen(false); }}>
          <section className="admin-card" role="dialog" aria-modal="true" aria-labelledby="admin-title">
            <button className="admin-close" type="button" onClick={() => setAdminOpen(false)} aria-label="Close">×</button>
            <span className="admin-eyebrow">PRIVATE DASHBOARD</span>
            <h2 id="admin-title">Scan activity</h2>
            {!scanStatsConfigured ? (
              <div className="admin-message">Connect Supabase and add the owner account settings to enable private scan stats. See <b>SCAN_STATS_SETUP.md</b> in the project folder.</div>
            ) : adminView === "new-password" ? (
              <form className="admin-form" onSubmit={updateAdminPassword}>
                <p>Choose a new password for your Owner stats account.</p>
                <label>New password<input type="password" autoComplete="new-password" minLength={8} required value={adminNewPassword} onChange={(e) => setAdminNewPassword(e.target.value)} /></label>
                <label>Confirm new password<input type="password" autoComplete="new-password" minLength={8} required value={adminConfirmPassword} onChange={(e) => setAdminConfirmPassword(e.target.value)} /></label>
                {adminError && <p className="admin-error">{adminError}</p>}
                <button className="admin-primary" disabled={adminBusy}>{adminBusy ? "Saving…" : "Save new password"}</button>
              </form>
            ) : adminView === "request-reset" ? (
              <form className="admin-form" onSubmit={requestAdminPasswordReset}>
                <p>We’ll email a secure reset link to your owner account.</p>
                <label>Email<input type="email" autoComplete="username" required value={adminEmail} onChange={(e) => setAdminEmail(e.target.value)} /></label>
                {adminError && <p className="admin-error">{adminError}</p>}
                <button className="admin-primary" disabled={adminBusy}>{adminBusy ? "Sending…" : "Send reset link"}</button>
                <button className="admin-back" type="button" onClick={() => { setAdminView("login"); setAdminError(""); }}>Back to sign in</button>
              </form>
            ) : adminView === "email-sent" ? (
              <div className="admin-form">
                <p>Check your inbox for the reset email. Open its link in this browser to choose a new password. If it doesn’t arrive, check spam and your Supabase email settings.</p>
                <button className="admin-secondary" type="button" onClick={() => { setAdminView("login"); setAdminError(""); }}>Back to sign in</button>
              </div>
            ) : adminView === "dashboard" && adminUser ? (
              <>
                <div className="scan-total"><b>{adminEvents.length}</b><span>successful receipt scans</span></div>
                <div className="scan-months">
                  {Object.entries(scansByMonth).length ? Object.entries(scansByMonth).map(([month, count]) => <div key={month}><span>{month}</span><b>{count}</b></div>) : <p>No successful scans recorded yet.</p>}
                </div>
                {adminError && <p className="admin-error">{adminError}</p>}
                <button className="admin-secondary" type="button" onClick={signOutAdmin}>Sign out</button>
              </>
            ) : (
              <form className="admin-form" onSubmit={signInAdmin}>
                <p>Sign in with the owner account to view totals. Only your account can read these records.</p>
                <label>Email<input type="email" autoComplete="username" required value={adminEmail} onChange={(e) => setAdminEmail(e.target.value)} /></label>
                <label>Password<input type="password" autoComplete="current-password" required value={adminPassword} onChange={(e) => setAdminPassword(e.target.value)} /></label>
                {adminError && <p className="admin-error">{adminError}</p>}
                <button className="admin-primary" disabled={adminBusy}>{adminBusy ? "Signing in…" : "Sign in"}</button>
                <button className="admin-back" type="button" onClick={() => { setAdminView("request-reset"); setAdminError(""); }}>Forgot password?</button>
              </form>
            )}
          </section>
        </div>
      )}
      {scanOpen && (
        <div
          className="scan-overlay"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setScanOpen(false);
              setScanPhoto("");
            }
          }}
        >
          <section
            className="scan-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="scan-title"
          >
            <button
              className="scan-close"
              aria-label="Close scanner"
              onClick={() => {
                setScanOpen(false);
                setScanPhoto("");
              }}
            >
              ×
            </button>
            <div className="scan-kicker">RECEIPT SCANNER</div>
            <h2 id="scan-title">Bring the bill in.</h2>
            <p className="scan-description">
              Take a clear photo of the receipt. We’ll find the item names and
              prices for you to review.
            </p>
            <input
              ref={cameraInput}
              className="hidden-file"
              type="file"
              accept="image/*"
              capture="environment"
              aria-label="Take a receipt photo"
              onChange={(e) => {
                scanReceipt(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
            <input
              ref={photoInput}
              className="hidden-file"
              type="file"
              accept="image/*"
              aria-label="Choose a receipt photo"
              onChange={(e) => {
                scanReceipt(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
            <div className="scan-actions">
              <button
                className="scan-primary"
                onClick={() => cameraInput.current?.click()}
              >
                ▣ Take a photo
              </button>
              <button
                className="scan-secondary"
                onClick={() => photoInput.current?.click()}
              >
                Choose a photo
              </button>
            </div>
            {scanPhoto && (
              <img
                className="receipt-preview"
                src={scanPhoto}
                alt="Receipt photo preview"
              />
            )}
            {scanStatus && (
              <p className="scan-status" role="status">
                {scanStatus}
              </p>
            )}
            {scannedRows.length > 0 && (
              <div className="scan-results">
                <div className="scan-table-head">
                  <span>ADD</span>
                  <span>ITEM</span>
                  <span>QTY</span>
                  <span>PRICE (CAD)</span>
                </div>
                {scannedRows.map((row) => (
                  <div className="scan-result-row" key={row.id}>
                    <input
                      type="checkbox"
                      checked={row.include}
                      aria-label={`Include ${row.name}`}
                      onChange={(e) =>
                        setScannedRows((current) =>
                          current.map((item) =>
                            item.id === row.id
                              ? { ...item, include: e.target.checked }
                              : item
                          )
                        )
                      }
                    />
                    <div
                      className="scan-item-name"
                      aria-label={`Scanned item name: ${row.name}`}
                      title={row.name}
                    >
                      {row.name}
                    </div>
                    <input
                      className="scan-quantity"
                      aria-label="Scanned item quantity"
                      type="number"
                      min="1"
                      step="1"
                      value={row.quantity || 1}
                      onChange={(e) =>
                        setScannedRows((current) =>
                          current.map((item) =>
                            item.id === row.id
                              ? { ...item, quantity: e.target.value }
                              : item
                          )
                        )
                      }
                    />
                    <div className="scan-price">
                      <span>$</span>
                      <input
                        aria-label="Scanned item price in CAD"
                        type="number"
                        min="0"
                        step="0.01"
                        value={row.price}
                        onChange={(e) =>
                          setScannedRows((current) =>
                            current.map((item) =>
                              item.id === row.id
                                ? { ...item, price: e.target.value }
                                : item
                            )
                          )
                        }
                      />
                    </div>
                  </div>
                ))}
                <button
                  className="scan-primary scan-add"
                  onClick={addScannedItems}
                >
                  Add selected items
                </button>
              </div>
            )}
            <p className="scan-privacy">
              Photo text is processed in your browser. Review the detected items
              and prices before adding.
            </p>
          </section>
        </div>
      )}
    </div>
  );
}
createRoot(document.getElementById("root")).render(<App />);
