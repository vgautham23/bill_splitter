import React, { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { calculateShares } from "./calculate.js";
import { readReceipt, warmReceiptReader } from "./ocr.js";
import {
  ensureBillHistoryUser,
  getSavedBills,
  ownerId,
  recordSuccessfulScan,
  saveBillRecord,
  scanStatsConfigured,
  supabase,
  supabaseConfigured,
} from "./scanStats.js";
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
function localDateValue(date = new Date()) {
  const offset = date.getTimezoneOffset();
  return new Date(date.getTime() - offset * 60_000).toISOString().slice(0, 10);
}
function formatBillDate(value) {
  return new Date(`${value}T12:00:00`).toLocaleDateString("en-CA", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}
function getItemShare(item, personIds, personId, mode) {
  return calculateShares([item], personIds, mode, 0)[personId]?.base || 0;
}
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
    [demoLoaded, setDemoLoaded] = useState(false),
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
    [savedBills, setSavedBills] = useState([]),
    [mySavedBills, setMySavedBills] = useState([]),
    [myHistoryUser, setMyHistoryUser] = useState(null),
    [historyOpen, setHistoryOpen] = useState(false),
    [historyBusy, setHistoryBusy] = useState(false),
    [historyError, setHistoryError] = useState(""),
    [billDate, setBillDate] = useState(() => localDateValue()),
    [billSaveStatus, setBillSaveStatus] = useState(""),
    [savingBill, setSavingBill] = useState(false),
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
    let active = true;
    supabase.auth.getSession().then(({ data, error }) => {
      const user = data?.session?.user;
      if (!active || error) return;
      if (user?.id === ownerId) {
        setAdminUser(user);
        loadAdminEvents(user).catch(() => {});
        loadSavedBills(user).catch(() => {});
      }
    });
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
      } else if (event === "SIGNED_OUT") {
        setAdminUser(null);
        setAdminEvents([]);
        setSavedBills([]);
      } else if (session?.user?.id === ownerId) {
        setAdminUser(session.user);
      }
    });
    return () => {
      active = false;
      subscription.unsubscribe();
    };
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
  function loadSampleSplit() {
    const samplePeople = [
      { id: "demo-maya", name: "Maya", color: palette[0] },
      { id: "demo-jules", name: "Jules", color: palette[1] },
      { id: "demo-sam", name: "Sam", color: palette[2] },
    ];
    const [maya, jules, sam] = samplePeople.map((person) => person.id);
    setPeople(samplePeople);
    setItems([
      { id: "demo-butter-chicken", name: "Butter Chicken", category: "Shared", price: 20.99, quantity: 1, people: [maya, sam], icon: "🍛" },
      { id: "demo-palak-paneer", name: "Palak Paneer", category: "Jules", price: 16.99, quantity: 1, people: [jules], icon: "🥘" },
      { id: "demo-aloo-gobi", name: "Aloo Gobi", category: "Shared", price: 14.99, quantity: 1, people: [maya, jules, sam], icon: "🥔" },
      { id: "demo-plain-rice", name: "Plain Rice", category: "Shared", price: 3.99, quantity: 1, people: [maya, jules, sam], icon: "🍚" },
      { id: "demo-naan", name: "Plain Naan", category: "Quantity split", price: 11.25, quantity: 3, people: [], unitAssignments: [[maya], [jules], [maya, sam]], icon: "🫓" },
    ]);
    setMode("items");
    setTaxEnabled(true);
    setDemoLoaded(true);
  }
  function resetSampleSplit() {
    setPeople([]);
    setItems([]);
    setMode("items");
    setTaxEnabled(true);
    setQuantitySplitId(null);
    setDemoLoaded(false);
  }
  function openReceiptScanner() {
    if (demoLoaded) return;
    setScanOpen(true);
    setScanStatus("Preparing the scanner…");
    warmReceiptReader()
      .then(() =>
        setScanStatus((current) =>
          current === "Preparing the scanner…" ? "Scanner ready." : current
        )
      )
      .catch(() =>
        setScanStatus((current) =>
          current === "Preparing the scanner…"
            ? "PaddleOCR is unavailable; the backup reader will be used."
            : current
        )
      );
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
    setScanStatus("Preparing receipt readers…");
    setScannedRows([]);
    try {
      const result = await readReceipt(file, setScanStatus);
      const rows = result.rows;
      setScannedRows(rows);
      if (rows.length) {
        // Analytics must never prevent receipt review from working.
        recordSuccessfulScan().catch(() => {});
      }
      const recognizedSubtotal = rows.reduce(
        (sum, row) => sum + Number(row.price || 0),
        0
      );
      const subtotalWarning =
        result.subtotalMatches === false && result.subtotalCents != null
          ? ` The recognized items total ${money(recognizedSubtotal)}, but the receipt subtotal is ${money(result.subtotalCents / 100)}. Check for missed or extra rows.`
          : "";
      const disagreementWarning = result.readerDisagreements
        ? ` The readers disagreed on ${result.readerDisagreements} item name${result.readerDisagreements === 1 ? "" : "s"}; compare the note beside the name.`
        : "";
      setScanStatus(
        rows.length
          ? `${result.needsReview ? "Please double-check the names and prices. " : ""}Found ${rows.length} possible item${
              rows.length === 1 ? "" : "s"
            } with ${result.reader}. Review and edit the results before adding.${subtotalWarning}${disagreementWarning}`
          : "Neither reader found reliable item prices. Try a sharper photo or add items manually."
      );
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
  function addManualScanRow() {
    setScannedRows((current) => [
      ...current,
      {
        id: `manual-${Date.now()}-${Math.random()}`,
        name: "",
        price: "",
        quantity: 1,
        include: true,
        manual: true,
      },
    ]);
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
  async function loadSavedBills(user) {
    if (!supabase || user?.id !== ownerId) return;
    const data = await getSavedBills(user.id);
    setSavedBills(data);
  }
  async function saveCurrentBillRecord(user) {
    if (!items.length || !user) return;
    setSavingBill(true);
    setBillSaveStatus("");
    const currentSubtotalCents = items.reduce(
      (sum, item) => sum + Math.round(Number(item.price || 0) * 100),
      0
    );
    const currentTaxCents = taxEnabled
      ? Math.round((currentSubtotalCents * 13) / 100)
      : 0;
    try {
      const saved = await saveBillRecord({
        userId: user.id,
        billDate,
        items,
        subtotalCents: currentSubtotalCents,
        taxCents: currentTaxCents,
        totalCents: currentSubtotalCents + currentTaxCents,
        taxEnabled,
      });
      if (user.id === ownerId) {
        setSavedBills((current) =>
          [saved, ...current.filter((bill) => bill.id !== saved.id)].slice(0, 100)
        );
      } else {
        setMySavedBills((current) =>
          [saved, ...current.filter((bill) => bill.id !== saved.id)].slice(0, 100)
        );
      }
      setBillSaveStatus("Bill saved to your private browser history.");
    } catch (error) {
      const code = error?.code ? ` (${error.code})` : "";
      const detail = error?.message ? ` ${error.message}` : "";
      const message = `Could not save the bill${code}.${detail}`.trim();
      setBillSaveStatus(message);
      setAdminError(message);
    } finally {
      setSavingBill(false);
    }
  }
  async function saveCurrentBill() {
    if (!items.length) return;
    if (!billDate) {
      setBillSaveStatus("Choose the date for this bill before saving.");
      return;
    }
    if (!supabaseConfigured) {
      setBillSaveStatus("Connect Supabase and run the updated setup.sql to enable bill history.");
      return;
    }
    try {
      const user = await ensureBillHistoryUser();
      setMyHistoryUser(user);
      await saveCurrentBillRecord(user);
    } catch {
      setBillSaveStatus("Could not start bill history. Enable Anonymous Sign-ins in Supabase, then try again.");
    }
  }
  async function openMyBillHistory() {
    if (!supabaseConfigured) {
      setBillSaveStatus("Connect Supabase to enable private bill history.");
      return;
    }
    setHistoryOpen(true);
    setHistoryBusy(true);
    setHistoryError("");
    try {
      const user = await ensureBillHistoryUser();
      setMyHistoryUser(user);
      setMySavedBills(await getSavedBills(user.id));
    } catch {
      setHistoryError("Could not open your history. Enable Anonymous Sign-ins in Supabase and check the saved_bills setup.");
    } finally {
      setHistoryBusy(false);
    }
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
      setAdminError(error ? "Sign-in failed. Check your email and password." : "Only the configured owner account can access this dashboard.");
      return;
    }
    setAdminUser(data.user);
    setAdminView("dashboard");
    setAdminPassword("");
    await Promise.all([
      loadAdminEvents(data.user).catch(() => setAdminError("Could not load scan stats. Check the Supabase setup.")),
      loadSavedBills(data.user).catch(() => setAdminError("Could not load bill history. Run the saved_bills setup in Supabase.")),
    ]);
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
      await Promise.all([loadAdminEvents(data.user), loadSavedBills(data.user)]);
    } catch {
      setAdminError("Password changed, but the owner dashboard could not be loaded.");
    }
  }
  async function signOutAdmin() {
    if (supabase) await supabase.auth.signOut();
    setAdminUser(null);
    setAdminEvents([]);
    setSavedBills([]);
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
            <span /> {supabaseConfigured ? "Bills save privately by date" : "This bill stays in this tab"}
          </span>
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
        <nav className="workflow-steps" aria-label="Bill splitting steps">
          {[
            ["People", people.length > 0],
            ["Items", items.length > 0],
            ["Assign", people.length > 0 && items.length > 0],
            ["Review", people.length > 0 && items.length > 0],
          ].map(([label, complete], index) => (
            <div className={`workflow-step ${complete ? "complete" : ""}`} key={label}>
              <span className="workflow-number">{complete ? "✓" : index + 1}</span>
              <span>{label}</span>
            </div>
          ))}
        </nav>
        {demoLoaded && (
          <div className="sample-banner">
            <span><b>Sample bill</b> · Reset the example before scanning a real bill.</span>
          </div>
        )}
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
                    Dinner at Restaurant <span className="verified">✦</span>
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
                  disabled={demoLoaded}
                  title={demoLoaded ? "Reset the example before scanning a real bill" : undefined}
                  onClick={openReceiptScanner}
                >
                  ▧ Scan a bill
                </button>
                {demoLoaded && (
                  <button className="reset-sample-action" onClick={resetSampleSplit}>
                    Reset example
                  </button>
                )}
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
                  <b>Ready when you are</b>
                  <span>Scan a bill, or add your first item below.</span>
                  {!items.length && !people.length && (
                    <button className="sample-button" onClick={loadSampleSplit}>
                      Preview a sample split
                    </button>
                  )}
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
              <div className="bill-save-panel">
                <label htmlFor="bill-date">Bill date</label>
                <div className="bill-save-controls">
                  <input
                    id="bill-date"
                    type="date"
                    value={billDate}
                    onChange={(event) => setBillDate(event.target.value)}
                    aria-label="Date for this bill"
                  />
                  <button
                    className="bill-save-button"
                    type="button"
                    disabled={!items.length || savingBill}
                    onClick={saveCurrentBill}
                  >
                    {savingBill ? "Saving…" : "Save bill"}
                  </button>
                  <button
                    className="bill-history-button"
                    type="button"
                    onClick={openMyBillHistory}
                  >
                    My saved bills
                  </button>
                </div>
                <small>Saved privately to this browser. Receipt photos and participant names aren’t saved.</small>
                {billSaveStatus && <p className="bill-save-status" role="status">{billSaveStatus}</p>}
              </div>
              <div className="each-title">
                <span>EVERYONE’S SHARE</span>
                <span>AMOUNT DUE</span>
              </div>
              <div className="shares">
                {people.map((p) => (
                  <details className="share-details" key={p.id}>
                    <summary className="share-row">
                      <span className="share-person">
                        <span
                          className="mini-avatar"
                          style={{ background: p.color }}
                        >
                          {p.name[0]}
                        </span>
                        <span>{p.name}</span>
                        {p.name === "You" && <small>YOU</small>}
                        <span className="share-view-hint">View items</span>
                      </span>
                      <span className="share-amount">
                        <b>{money(totals[p.id]?.total)}</b>
                        <span className="share-chevron" aria-hidden="true">⌄</span>
                      </span>
                    </summary>
                    <div className="share-breakdown">
                      {items.map((item) => {
                        const itemShare = getItemShare(
                          item,
                          people.map((person) => person.id),
                          p.id,
                          mode
                        );
                        if (!itemShare) return null;
                        return (
                          <div className="share-item-line" key={item.id}>
                            <span>{item.quantity > 1 ? `${item.quantity}× ` : ""}{item.name}</span>
                            <span className="share-item-value">
                              {Number(item.price) > 0 && (
                                <small title="Percentage of this item's full price">
                                  {`${Number(((itemShare / Number(item.price)) * 100).toFixed(1))}%`}
                                </small>
                              )}
                              <b>{money(itemShare)}</b>
                            </span>
                          </div>
                        );
                      })}
                      {taxEnabled && (
                        <div className="share-item-line share-tax-line">
                          <span>HST (13%)</span>
                          <b>{money(totals[p.id]?.tax)}</b>
                        </div>
                      )}
                      <div className="share-item-line share-subtotal-line">
                        <span>Total due</span>
                        <b>{money(totals[p.id]?.total)}</b>
                      </div>
                    </div>
                  </details>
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
            Gautham's BILL SPLITTER <i>·</i> 2027
          </span>
          <button className="admin-link" type="button" onClick={() => { setAdminOpen(true); setAdminError(""); setAdminView(adminUser ? "dashboard" : "login"); }}>Owner stats</button>
        </footer>
      </main>
      {adminOpen && (
        <div className="admin-overlay" onClick={(event) => { if (event.target === event.currentTarget) setAdminOpen(false); }}>
          <section className="admin-card" role="dialog" aria-modal="true" aria-labelledby="admin-title">
            <button className="admin-close" type="button" onClick={() => setAdminOpen(false)} aria-label="Close">×</button>
            <span className="admin-eyebrow">PRIVATE DASHBOARD</span>
            <h2 id="admin-title">Owner dashboard</h2>
            {!scanStatsConfigured ? (
              <div className="admin-message">Connect Supabase and add the owner account settings to enable private scan stats and bill history. See <b>SCAN_STATS_SETUP.md</b> in the project folder.</div>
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
                <section className="saved-bill-history" aria-labelledby="saved-history-title">
                  <div className="history-heading">
                    <div>
                      <h3 id="saved-history-title">Saved bills</h3>
                      <p>Private history · latest 100</p>
                    </div>
                    <span>{savedBills.length}</span>
                  </div>
                  {savedBills.length ? (
                    <div className="history-list">
                      {savedBills.map((bill) => (
                        <details className="history-record" key={bill.id}>
                          <summary>
                            <span className="history-date">{formatBillDate(bill.bill_date)}</span>
                            <span className="history-item-count">{bill.items.length} items</span>
                            <b>{money(bill.total_cents / 100)}</b>
                          </summary>
                          <ul>
                            {bill.items.map((item, index) => (
                              <li key={`${bill.id}-${index}`}>
                                <span>{item.quantity > 1 ? `${item.quantity}× ` : ""}{item.name}</span>
                                <b>{money(item.price_cents / 100)}</b>
                              </li>
                            ))}
                          </ul>
                          <div className="history-totals">
                            <span>Subtotal <b>{money(bill.subtotal_cents / 100)}</b></span>
                            <span>HST <b>{money(bill.tax_cents / 100)}</b></span>
                          </div>
                        </details>
                      ))}
                    </div>
                  ) : (
                    <p className="history-empty">No saved bills yet. Review a bill, choose its date, and save it from the breakdown.</p>
                  )}
                </section>
                {adminError && <p className="admin-error">{adminError}</p>}
                <button className="admin-secondary" type="button" onClick={signOutAdmin}>Sign out</button>
              </>
            ) : (
              <form className="admin-form" onSubmit={signInAdmin}>
                <p>Sign in with the owner account to view scan totals and manage your private bill history.</p>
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
            {scanPhoto && (
              <button className="scan-add-manual" onClick={addManualScanRow}>
                + Add an item manually
              </button>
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
                    <div className="scan-name-cell">
                      <input
                        className={`scan-item-name ${row.ocrAlternative ? "scan-name-disagrees" : ""}`}
                        aria-label={row.manual ? "Manual item name" : `Scanned item name: ${row.name}`}
                        placeholder={row.manual ? "Item name" : undefined}
                        value={row.name}
                        onChange={(e) =>
                          setScannedRows((current) =>
                            current.map((item) =>
                              item.id === row.id ? { ...item, name: e.target.value } : item
                            )
                          )
                        }
                      />
                      {row.ocrAlternative && <small>Other reader: {row.ocrAlternative}</small>}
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
                    <div className={`scan-price ${row.manual ? "is-editable" : "is-readonly"}`}>
                      <span>$</span>
                      {row.manual ? (
                        <input
                          aria-label="Manual item price in CAD"
                          type="number"
                          min="0"
                          step="0.01"
                          placeholder="0.00"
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
                      ) : (
                        <span className="scan-readonly-price">{Number(row.price).toFixed(2)}</span>
                      )}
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
              Your photo is processed on this device. No photo is uploaded. Review items and prices before adding.
            </p>
          </section>
        </div>
      )}
      {historyOpen && (
        <div className="admin-overlay" onClick={(event) => { if (event.target === event.currentTarget) setHistoryOpen(false); }}>
          <section className="admin-card" role="dialog" aria-modal="true" aria-labelledby="my-history-title">
            <button className="admin-close" type="button" onClick={() => setHistoryOpen(false)} aria-label="Close saved bills">×</button>
            <span className="admin-eyebrow">YOUR BILL HISTORY</span>
            <h2 id="my-history-title">My saved bills</h2>
            <p className="history-private-note">Only this browser session can access these bills. Clearing browser data or switching devices may lose access.</p>
            {historyBusy ? (
              <p className="history-empty">Loading your saved bills…</p>
            ) : historyError ? (
              <p className="admin-error">{historyError}</p>
            ) : mySavedBills.length ? (
              <div className="history-list">
                {mySavedBills.map((bill) => (
                  <details className="history-record" key={bill.id}>
                    <summary>
                      <span className="history-date">{formatBillDate(bill.bill_date)}</span>
                      <span className="history-item-count">{bill.items.length} items</span>
                      <b>{money(bill.total_cents / 100)}</b>
                    </summary>
                    <ul>
                      {bill.items.map((item, index) => (
                        <li key={`${bill.id}-${index}`}>
                          <span>{item.quantity > 1 ? `${item.quantity}× ` : ""}{item.name}</span>
                          <b>{money(item.price_cents / 100)}</b>
                        </li>
                      ))}
                    </ul>
                    <div className="history-totals">
                      <span>Subtotal <b>{money(bill.subtotal_cents / 100)}</b></span>
                      <span>HST <b>{money(bill.tax_cents / 100)}</b></span>
                    </div>
                  </details>
                ))}
              </div>
            ) : (
              <p className="history-empty">No saved bills yet. Review a bill, choose its date, and save it from the breakdown.</p>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
createRoot(document.getElementById("root")).render(<App />);
