import { useEffect, useMemo, useState } from "react";
import { supabase } from "../../lib/supabaseClient";
import { formatDateFrSafe, formatCurrencyUSD } from "../../lib/dateUtils";
import { useGlobalAlert } from "../../components/GlobalAlert";
import {
  getAcademicYearFromDate,
  getCurrentAcademicYear,
} from "../../lib/academicYear";


// Calculate and update remaining capacity only for main session rows
// Compute remaining capacity for main rows (don’t touch child rows)
// Compute remaining capacity per SERIES = course + start_time + days_of_week (+ date range)
// We count enrollments by first finding the sessions that belong to the series,
// then counting active enrollments whose session_id is in that set.


async function computeMainRowCapacities(seriesRows, supabase) {
  const result = [];

  for (const s of seriesRows || []) {
    // 1) get all session ids that belong to this series slot
    const { data: sessIds, error: sessErr } = await supabase
      .from("sessions")
      .select("id")
      .eq("course_id", s.course_id)
      .eq("start_time", s.start_time)
      .gte("start_date", s.start_date)
      .lte("start_date", s.end_date)
      .in("day_of_week", Array.isArray(s.days_of_week) ? s.days_of_week : [])
      .neq("status", "cancelled"); // don't count canceled sessions

    if (sessErr) {
      console.error("Session-id fetch error for series", s.id, sessErr.message);
      result.push({ ...s, capacity_remaining: s.capacity });
      continue;
    }

    const ids = (sessIds || []).map(r => r.id);
    if (ids.length === 0) {
      // No generated sessions in range — keep original capacity
      result.push({ ...s, capacity_remaining: s.capacity });
      continue;
    }

    // 2) count active enrollments on those sessions
    const { count, error: cntErr } = await supabase
      .from("enrollments")
      .select("*", { count: "exact", head: true })
      .in("session_id", ids)
      .eq("status", "active");

    if (cntErr) {
      console.error("Enrollment count error for series", s.id, cntErr.message);
      result.push({ ...s, capacity_remaining: s.capacity });
      continue;
    }

    const remaining = Math.max(0, (s.capacity ?? 15) - (count ?? 0));
    result.push({ ...s, capacity_remaining: remaining });
  }

  return result;
}




const DOW_SHORT = { 1: "Dim", 2: "Lun", 3: "Mar", 4: "Mer", 5: "Jeu", 6: "Ven", 7: "Sam" };
const DOW_LABEL = {
  1: "Dimanche (Fermé)",
  2: "Lundi",
  3: "Mardi",
  4: "Mercredi",
  5: "Jeudi",
  6: "Vendredi",
  7: "Samedi",
};


function* eachDay(start, end) {
  const dt = new Date(start);
  const last = new Date(end);
  while (dt <= last) {
    yield new Date(dt);
    dt.setDate(dt.getDate() + 1);
  }
}

export default function AdminSessions() {
  const { showAlert, showConfirm } = useGlobalAlert();

// School year
const [schoolYearFilter, setSchoolYearFilter] = useState(
  getCurrentAcademicYear()
);

// series list & expansion
const [series, setSeries] = useState([]);
  const [expanded, setExpanded] = useState({}); // { [seriesId]: true|false }
  const [sessionsBySeries, setSessionsBySeries] = useState({}); // { [seriesId]: Session[] }

  // Manual day management: cancel / restore / reproduce selected sessions
const [dayManagementDate, setDayManagementDate] = useState("");
const [dayManagementSessions, setDayManagementSessions] = useState([]);
const [selectedDaySessionIds, setSelectedDaySessionIds] = useState([]);
const [replacementDate, setReplacementDate] = useState("");
const [dayManagementLoading, setDayManagementLoading] = useState(false);
const [dayManagementActionLoading, setDayManagementActionLoading] = useState(false);
const [loadedDayDate, setLoadedDayDate] = useState("");
const [createDayMode, setCreateDayMode] = useState(false);
const [referenceDate, setReferenceDate] = useState("");
const [referenceSessions, setReferenceSessions] = useState([]);
const [selectedReferenceIds, setSelectedReferenceIds] = useState([]);
const [referenceLoading, setReferenceLoading] = useState(false);
const [referenceLoaded, setReferenceLoaded] = useState(false);
  

  // courses for display in list and in form
  const [courses, setCourses] = useState([]);

  // create / edit form state
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState({
    course_id: "",
    start_date: "",
    end_date: "",
    start_time: "",
    duration_hours: 2,
    capacity: 15,
    booking_mode: "allow",
    days: [], // [2..7] (no 1)
    status: "active",
  });

  // load initial data
  useEffect(() => {
    fetchCourses();
    fetchSeries();
  }, []);

  async function fetchCourses() {
    const { data, error } = await supabase.from("courses").select("id,name").order("created_at", { ascending: false });
    if (error) console.error("courses error", error);
    else setCourses(data || []);
  }

  async function fetchSeries() {
    const { data, error } = await supabase
  .from("session_series")
  .select("id, course_id, start_date, end_date, days_of_week, start_time, duration_hours, capacity, booking_mode, status, courses(name)")
  .order("created_at", { ascending: false });

if (error) {
  console.error("series fetch error:", error.message);
  setSeries([]);
  return;
} else {
      const withCaps = await computeMainRowCapacities(data || [], supabase);
setSeries(withCaps);

    }
  }

  // Expand/collapse row (click entire row)
  const onRowClick = async (row) => {
    setExpanded((prev) => ({ ...prev, [row.id]: !prev[row.id] }));
    // lazy-load sessions when expanding
    if (!expanded[row.id]) {
      await loadSessionsForSeries(row);
    }
  };

const [hoveredSeries, setHoveredSeries] = useState(null);
const [enrolledStudents, setEnrolledStudents] = useState({});


useEffect(() => {
  async function loadEnrolledStudents() {
    const allSessionIds = Object.values(sessionsBySeries)
      .flat()
      .map((s) => s.id);

    if (!allSessionIds.length) {
      setEnrolledStudents({});
      return;
    }

    const { data, error } = await supabase
      .from("enrollments")
      .select("id, full_name, session_id")
      .in("session_id", allSessionIds)
      .eq("status", "active");

    if (error) {
      console.error("loadEnrolledStudents error:", error.message);
      return;
    }

    const grouped = data.reduce((acc, item) => {
      const sid = item.session_id;
      acc[sid] = acc[sid] || [];
      acc[sid].push(item);
      return acc;
    }, {});

    setEnrolledStudents(grouped);
  }

  loadEnrolledStudents();
}, [sessionsBySeries]);



  // Load sessions that belong to a series signature
  async function loadSessionsForSeries(s) {
  // First find the normal sessions that belong to this series.
  const { data: normalSessions, error: normalError } = await supabase
    .from("sessions")
    .select(`
      id,
      course_id,
      start_date,
      academic_date,
      start_time,
      duration_hours,
      capacity,
      booking_mode,
      status,
      day_of_week,
      session_group,
      session_type,
      replaces_session_id,
      counts_academically,
      courses(name)
    `)
    .eq("course_id", s.course_id)
    .eq("start_time", s.start_time)
    .gte("start_date", s.start_date)
    .lte("start_date", s.end_date)
    .in("day_of_week", s.days_of_week || [])
    .order("start_date", { ascending: true });

  if (normalError) {
    console.error("sessions fetch error", normalError);
    return;
  }

  const sessionGroups = [
    ...new Set(
      (normalSessions || [])
        .map((session) => session.session_group)
        .filter(Boolean)
    ),
  ];

  let replacementSessions = [];

  if (sessionGroups.length > 0) {
    const { data, error } = await supabase
      .from("sessions")
      .select(`
        id,
        course_id,
        start_date,
        academic_date,
        start_time,
        duration_hours,
        capacity,
        booking_mode,
        status,
        day_of_week,
        session_group,
        session_type,
        replaces_session_id,
        counts_academically,
        courses(name)
      `)
      .in("session_group", sessionGroups)
      .eq("session_type", "replacement")
      .gte("academic_date", s.start_date)
      .lte("academic_date", s.end_date)
      .order("start_date", { ascending: true });

    if (error) {
      console.error("replacement sessions fetch error", error);
      return;
    }

    replacementSessions = data || [];
  }

  const merged = [
    ...(normalSessions || []),
    ...replacementSessions,
  ];

  // Remove duplicates in case a replacement also happens to match
  // the normal series signature.
  const uniqueSessions = Array.from(
    new Map(
      merged.map((session) => [session.id, session])
    ).values()
  ).sort((a, b) => {
    const dateCompare = String(a.start_date).localeCompare(
      String(b.start_date)
    );

    if (dateCompare !== 0) return dateCompare;

    return String(a.start_time).localeCompare(
      String(b.start_time)
    );
  });

  setSessionsBySeries((old) => ({
    ...old,
    [s.id]: uniqueSessions,
  }));
}

  // Cancel a single session
  async function cancelSession(sessionId, seriesId, e) {
    e?.stopPropagation?.();
    const { error } = await supabase.from("sessions").update({ status: "cancelled" }).eq("id", sessionId);
    if (error) {
      alert("Erreur lors de l'annulation.");
      console.error(error);
      return;
    }
    
    // local refresh
    setSessionsBySeries((old) => ({
      ...old,
      [seriesId]: (old[seriesId] || []).map((x) => (x.id === sessionId ? { ...x, status: "cancelled" } : x)),
    }));
  }

  // Helpers
  const daysString = (arr) => (arr || []).map((d) => DOW_SHORT[d] || d).join(", ");

  // --- Form handling

  const resetForm = () => {
    setEditingId(null);
    setForm({
      course_id: "",
      start_date: "",
      end_date: "",
      start_time: "",
      duration_hours: 2,
      capacity: 15,
      booking_mode: "allow",
      days: [],
      status: "active",
    });
  };

  const startEditing = (row, e) => {
    e?.stopPropagation?.();
    setEditingId(row.id);
    setForm({
      course_id: row.course_id || "",
      start_date: row.start_date || "",
      end_date: row.end_date || "",
      start_time: row.start_time || "",
      duration_hours: row.duration_hours ?? 2,
      capacity: row.capacity ?? 15,
      booking_mode: row.booking_mode || "allow",
      days: (row.days_of_week || []).slice(),
      status: row.status || "active",
    });
    // ensure expanded to see sessions while editing
    setExpanded((prev) => ({ ...prev, [row.id]: true }));
    loadSessionsForSeries(row);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const onFormChange = (e) => {
    const { name, value, type, checked } = e.target;
    if (name === "days") {
      const v = parseInt(value, 10);
      setForm((prev) => ({
        ...prev,
        days: checked ? [...prev.days, v] : prev.days.filter((d) => d !== v),
      }));
    } else if (name === "duration_hours" || name === "capacity") {
      setForm((prev) => ({ ...prev, [name]: Number(value) }));
    } else {
      setForm((prev) => ({ ...prev, [name]: value }));
    }
  };

  // Restore a single session (uses seriesId to locally refresh that expanded list)
async function restoreSession(sessionId, seriesId, e) {
  e?.stopPropagation?.();
  const { error } = await supabase
    .from("sessions")
    .update({ status: "active" })
    .eq("id", sessionId);

  if (error) {
    alert("Erreur lors de la restauration.");
    console.error(error);
    return;
  }

  // local refresh of the expanded child list
  setSessionsBySeries((old) => ({
    ...old,
    [seriesId]: (old[seriesId] || []).map((x) =>
      x.id === sessionId ? { ...x, status: "active" } : x
    ),
  }));

  // refresh series header (capacity)
  const { data } = await supabase
    .from("session_series")
    .select("id, course_id, start_date, end_date, days_of_week, start_time, duration_hours, capacity, booking_mode, status, courses(name)")
    .order("created_at", { ascending: false });
  const withCaps = await computeMainRowCapacities(data || [], supabase);
  setSeries(withCaps);

  alert("Séance restaurée avec succès ✅");
}

// ============================================================
// MANUAL DAY MANAGEMENT
// Cancel / restore / reproduce selected sessions
// ============================================================

async function loadSessionsForDate(date = dayManagementDate) {
  if (!date) {
    await showAlert("Veuillez choisir une date.");
    return;
  }

  setDayManagementLoading(true);
setLoadedDayDate("");
setDayManagementSessions([]);
setSelectedDaySessionIds([]);
setReplacementDate("");
setCreateDayMode(false);
setReferenceDate("");
setReferenceSessions([]);
setSelectedReferenceIds([]);
setReferenceLoaded(false);

  try {
    const { data, error } = await supabase
      .from("sessions")
      .select(`
        id,
        course_id,
        start_date,
        academic_date,
        start_time,
        duration_hours,
        capacity,
        booking_mode,
        status,
        day_of_week,
        session_group,
        session_type,
        replaces_session_id,
        counts_academically,
        courses(name)
      `)
      .eq("start_date", date)
      .order("start_time", { ascending: true });

    if (error) throw error;

    setDayManagementSessions(data || []);
setSelectedDaySessionIds([]);
setReplacementDate("");
setLoadedDayDate(date);
  } catch (error) {
    console.error("loadSessionsForDate error:", error);
    await showAlert(
      "❌ Erreur lors du chargement des séances : " + error.message
    );
  } finally {
    setDayManagementLoading(false);
  }
}

function toggleDaySessionSelection(sessionId) {
  setSelectedDaySessionIds((current) =>
    current.includes(sessionId)
      ? current.filter((id) => id !== sessionId)
      : [...current, sessionId]
  );
}

function toggleAllDaySessions() {
  if (
    dayManagementSessions.length > 0 &&
    selectedDaySessionIds.length === dayManagementSessions.length
  ) {
    setSelectedDaySessionIds([]);
    return;
  }

  setSelectedDaySessionIds(
    dayManagementSessions.map((session) => session.id)
  );
}

async function refreshAfterDayManagement() {
  await fetchSeries();

  // Avoid showing stale child-session data after a manual operation.
  setExpanded({});
  setSessionsBySeries({});

  if (dayManagementDate) {
    await loadSessionsForDate(dayManagementDate);
  }
}

async function handleBulkSessionStatus(status) {
  if (!selectedDaySessionIds.length) {
    await showAlert("Veuillez sélectionner au moins une séance.");
    return;
  }

  const label =
    status === "cancelled" ? "annuler" : "restaurer";

  const confirmed = await showConfirm(
    `Voulez-vous ${label} les ${selectedDaySessionIds.length} séance(s) sélectionnée(s) ?`
  );

  if (!confirmed) return;

  setDayManagementActionLoading(true);

  try {
    const { data, error } = await supabase.rpc(
      "admin_set_sessions_status",
      {
        p_session_ids: selectedDaySessionIds,
        p_status: status,
      }
    );

    if (error) throw error;

    await refreshAfterDayManagement();

    await showAlert(
      status === "cancelled"
        ? `✅ ${data ?? selectedDaySessionIds.length} séance(s) annulée(s).`
        : `✅ ${data ?? selectedDaySessionIds.length} séance(s) restaurée(s).`
    );
  } catch (error) {
    console.error("handleBulkSessionStatus error:", error);
    await showAlert(
      "❌ Erreur lors de la modification des séances : " + error.message
    );
  } finally {
    setDayManagementActionLoading(false);
  }
}

async function handleReproduceSessions() {
  if (!selectedDaySessionIds.length) {
    await showAlert("Veuillez sélectionner au moins une séance à reproduire.");
    return;
  }

  if (!replacementDate) {
    await showAlert("Veuillez choisir la nouvelle date.");
    return;
  }

  if (replacementDate === dayManagementDate) {
    await showAlert(
      "La nouvelle date doit être différente de la date d'origine."
    );
    return;
  }

  const selectedSessions = dayManagementSessions.filter((session) =>
    selectedDaySessionIds.includes(session.id)
  );

  const nonCancelledSessions = selectedSessions.filter(
    (session) => session.status !== "cancelled"
  );

  if (nonCancelledSessions.length > 0) {
    await showAlert(
      "Toutes les séances à reproduire doivent d'abord être annulées."
    );
    return;
  }

  const confirmed = await showConfirm(
    `Reproduire ${selectedDaySessionIds.length} séance(s) du ${formatDateFrSafe(
      dayManagementDate
    )} au ${formatDateFrSafe(replacementDate)} ?`
  );

  if (!confirmed) return;

  setDayManagementActionLoading(true);

  try {
    const { data, error } = await supabase.rpc(
      "admin_reproduce_sessions",
      {
        p_source_session_ids: selectedDaySessionIds,
        p_target_date: replacementDate,
      }
    );

    if (error) throw error;

    const createdCount = data?.length ?? selectedDaySessionIds.length;

    await refreshAfterDayManagement();

    await showAlert(
      `✅ ${createdCount} séance(s) reproduite(s) au ${formatDateFrSafe(
        replacementDate
      )}.`
    );
  } catch (error) {
    console.error("handleReproduceSessions error:", error);

    let message = error.message || "Erreur inconnue.";

    if (
      message.includes("sessions_course_id_start_date_start_time") ||
      message.includes("ux_sessions_unique") ||
      message.includes("duplicate key")
    ) {
      message =
        "Une ou plusieurs séances existent déjà à cette date et à cette heure.";
    }

    await showAlert(
      "❌ Impossible de reproduire les séances : " + message
    );
  } finally {
    setDayManagementActionLoading(false);
  }
}

async function loadReferenceSessions() {
  if (!referenceDate) {
    await showAlert("Veuillez choisir une date de référence.");
    return;
  }

  if (referenceDate === dayManagementDate) {
    await showAlert(
      "La date de référence doit être différente de la date à créer."
    );
    return;
  }

  setReferenceLoading(true);
  setReferenceSessions([]);
  setSelectedReferenceIds([]);
  setReferenceLoaded(false);

  try {
    const { data, error } = await supabase
      .from("sessions")
      .select(`
        id,
        course_id,
        start_time,
        duration_hours,
        capacity,
        status,
        session_group,
        booking_mode,
        courses(name)
      `)
      .eq("start_date", referenceDate)
      .eq("status", "active")
      .order("start_time", { ascending: true });

    if (error) throw error;

    setReferenceSessions(data || []);
    setSelectedReferenceIds(
      (data || []).map((session) => session.id)
    );
    setReferenceLoaded(true);

  } catch (error) {
    console.error("loadReferenceSessions error:", error);

    await showAlert(
      "❌ Erreur lors du chargement : " + error.message
    );
  } finally {
    setReferenceLoading(false);
  }
}

async function handleAddExtraSessions() {
  const targetDate = createDayMode
    ? dayManagementDate
    : replacementDate;

  const sourceDate = createDayMode
    ? referenceDate
    : dayManagementDate;

  const sourceIds = createDayMode
    ? [...selectedReferenceIds]
    : [...selectedDaySessionIds];

  if (
    createDayMode &&
    (
      loadedDayDate !== dayManagementDate ||
      dayManagementSessions.length > 0 ||
      !referenceLoaded
    )
  ) {
    await showAlert(
      "Veuillez charger la journée et les séances de référence."
    );
    return;
  }

  if (!sourceIds.length) {
    await showAlert(
      "Veuillez sélectionner au moins une séance."
    );
    return;
  }

  if (!targetDate || !sourceDate) {
    await showAlert("Veuillez choisir les dates.");
    return;
  }

  if (targetDate === sourceDate) {
    await showAlert(
      "La nouvelle date doit être différente de la date d'origine."
    );
    return;
  }

  const confirmed = await showConfirm(
    `Créer ${sourceIds.length} séance(s) supplémentaire(s) le ${formatDateFrSafe(
      targetDate
    )} ? Les séances d'origine resteront inchangées.`
  );

  if (!confirmed) return;

  setDayManagementActionLoading(true);

  try {
    const { data, error } = await supabase.rpc(
      "admin_add_extra_sessions",
      {
        p_source_session_ids: sourceIds,
        p_target_date: targetDate,
      }
    );

    if (error) throw error;

    const createdCount = data?.length ?? sourceIds.length;

    await fetchSeries();

    setExpanded({});
    setSessionsBySeries({});

    setDayManagementDate(targetDate);
    await loadSessionsForDate(targetDate);

    await showAlert(
      `✅ ${createdCount} séance(s) supplémentaire(s) créée(s) le ${formatDateFrSafe(
        targetDate
      )}.`
    );
  } catch (error) {
    console.error("handleAddExtraSessions error:", error);

    let message = error.message || "Erreur inconnue.";

    if (
      error.code === "23505" ||
      message.includes("ux_sessions_unique") ||
      message.includes("duplicate key")
    ) {
      message =
        "Une ou plusieurs séances existent déjà à cette date et à cette heure.";
    }

    await showAlert(
      "❌ Impossible de créer les séances supplémentaires : " +
        message
    );
  } finally {
    setDayManagementActionLoading(false);
  }
}

  async function handleSave(e) {
    e?.preventDefault?.();
    const { course_id, start_date, end_date, start_time, duration_hours, capacity, booking_mode, days, status } = form;
    if (!course_id || !start_date || !end_date || !start_time || !days.length) {
      alert("Veuillez remplir tous les champs et choisir au moins un jour (Dimanche exclu).");
      return;
    }
    if (days.includes(1)) {
      alert("Dimanche est fermé.");
      return;
    }

    if (!editingId) {
      // CREATE: insert into session_series (DB trigger will generate sessions)
      const payload = {
        course_id,
        start_date,
        end_date,
        days_of_week: days,
        start_time,
        duration_hours,
        capacity,
        booking_mode,
        status: status || "active",
      };
      const { error } = await supabase.from("session_series").insert([payload]);
      if (error) {
        console.error(error);
        alert("Erreur lors de la création de la série : " + error.message);
        return;
      }
      await fetchSeries();
      resetForm();
      alert("✅ Série créée, séances générées !");
      return;
    }

    // UPDATE: update the series
    const updatePayload = {
      course_id,
      start_date,
      end_date,
      days_of_week: days,
      start_time,
      duration_hours,
      capacity,
      booking_mode,
      status,
    };
    const { error: upErr } = await supabase.from("session_series").update(updatePayload).eq("id", editingId);
    if (upErr) {
      console.error(upErr);
      alert("Erreur lors de la mise à jour de la série : " + upErr.message);
      return;
    }

    // Regenerate FUTURE sessions: delete future matching ones then insert new ones
    const today = new Date();
    const todayISO = toISODate(today);
    const regenFrom = todayISO > start_date ? todayISO : start_date;

    // 1) delete future sessions for this signature
    const { error: delErr } = await supabase
      .from("sessions")
      .delete()
      .eq("course_id", course_id)
      .eq("start_time", start_time)
      .gte("start_date", todayISO)
      .gte("start_date", regenFrom)
      .lte("start_date", end_date)
.in("day_of_week", days)
.eq("session_type", "normal");
    if (delErr) {
      console.error(delErr);
      alert("Série mise à jour (partielle). Erreur pendant la régénération des séances : " + delErr.message);
      await fetchSeries();
      resetForm();
      return;
    }

    // 2) generate future dates client-side and insert (respect Sunday exclusion)
    // Build map to count occurrences per month and per weekday
function isFifthWeekday(date, dow) {
  const y = date.getFullYear();
  const m = date.getMonth(); // 0..11

  // Count previous occurrences of the same weekday in the SAME month
  let count = 0;
  for (let d = 1; d <= date.getDate(); d++) {
    const test = new Date(y, m, d);
    const testDow = test.getDay() === 0 ? 1 : test.getDay() + 1; // convert 0–6 into 1–7

    if (testDow === dow) {
      count++;
    }
  }

  return count === 5; // true if this date is the 5th repeating weekday
}

const newRows = [];
const start = new Date(start_date);
const end = new Date(end_date);

for (const d of eachDay(start, end)) {
  const jsDow = d.getDay(); // 0=Sun..6=Sat
  const dow = jsDow === 0 ? 1 : jsDow + 1; // convert to 1..7
  const iso = toISODate(d);

  if (iso < todayISO) continue;
  if (dow === 1) continue;           // skip Sunday
  if (!days.includes(dow)) continue; // skip non-selected weekday

  // ⛔ NEW RULE: SKIP 5th weekday of the month
  if (isFifthWeekday(d, dow)) {
    console.log("Skipping 5th weekday", iso, "dow:", dow);
    continue;
  }

  // OK → create a real session
  newRows.push({
  course_id,
  start_date: iso,
  end_date: iso,
  academic_date: iso,
  day_of_week: dow,
  start_time,
  duration_hours,
  capacity,
  booking_mode,
  status: "active",
  session_type: "normal",
  counts_academically: true,
});
}


    if (newRows.length) {
      const { error: insErr } = await supabase.from("sessions").insert(newRows);
      if (insErr) {
        console.error(insErr);
        alert("Série mise à jour (partielle). Erreur à l’insertion des nouvelles séances : " + insErr.message);
      }
    }

    await fetchSeries();
    // refresh expanded list if that row is open
    const row = series.find((r) => r.id === editingId);
    if (row) await loadSessionsForSeries({ ...row, ...updatePayload });
    resetForm();
    alert("✅ Série mise à jour et futures séances régénérées.");
  }

  async function handleDelete(row, e) {
  e?.stopPropagation?.();

  const confirmed = await showConfirm(
    "Supprimer cette série et ses séances associées ?"
  );
  if (!confirmed) return;

  // 1️⃣ Delete sessions
  const { error: delSessErr } = await supabase
    .from("sessions")
    .delete()
    .eq("course_id", row.course_id)
    .eq("start_time", row.start_time)
    .gte("start_date", row.start_date)
    .lte("start_date", row.end_date)
.in("day_of_week", row.days_of_week || [])
.eq("session_type", "normal");

  if (delSessErr) {
    console.error(delSessErr);
    await showAlert(
      "❌ Erreur lors de la suppression des séances : " + delSessErr.message
    );
    return;
  }

    const { error } = await supabase.from("session_series").delete().eq("id", row.id);
    if (error) {
      console.error(error);
      alert("Erreur lors de la suppression de la série : " + error.message);
      return;
    }

    // local update
    setSeries((list) => list.filter((s) => s.id !== row.id));
    setExpanded((ex) => {
      const n = { ...ex };
      delete n[row.id];
      return n;
    });
    const sb = { ...sessionsBySeries };
    delete sb[row.id];
    setSessionsBySeries(sb);
  }

  const courseNameById = useMemo(() => {
    const m = new Map();
    for (const c of courses) m.set(c.id, c.name);
    return m;
  }, [courses]);

  const availableSchoolYears = useMemo(() => {
  const years = new Set();

  for (const row of series || []) {
    if (!row.start_date) continue;

    const year = getAcademicYearFromDate(row.start_date);
    if (year) years.add(year);
  }

  return Array.from(years).sort().reverse();
}, [series]);

const filteredSeries = useMemo(() => {
  if (!schoolYearFilter) return series;

  return (series || []).filter(
    (row) => getAcademicYearFromDate(row.start_date) === schoolYearFilter
  );
}, [series, schoolYearFilter]);

  return (
    <div className="p-6">
      {/* Form */}
      <div className="bg-white border p-4 rounded shadow mb-6">
        <h3 className="font-semibold mb-3">
          {editingId ? "Modifier la série" : "Créer une série de séances"}
        </h3>

        <div className="grid grid-cols-2 gap-3">
          <label>
            Cours
            <select
              name="course_id"
              value={form.course_id}
              onChange={onFormChange}
              className="border p-1 rounded w-full"
            >
              <option value="">-- Choisir un cours --</option>
              {courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>

          <label>
            Début
            <input
              type="date"
              name="start_date"
              value={form.start_date}
              onChange={onFormChange}
              className="border p-1 rounded w-full"
            />
          </label>

          <label>
            Fin
            <input
              type="date"
              name="end_date"
              value={form.end_date}
              onChange={onFormChange}
              className="border p-1 rounded w-full"
            />
          </label>

          <label>
            Heure
            <input
              type="time"
              name="start_time"
              value={form.start_time}
              onChange={onFormChange}
              className="border p-1 rounded w-full"
            />
          </label>

          <label>
            Durée (h)
            <input
              type="number"
              name="duration_hours"
              value={form.duration_hours}
              onChange={onFormChange}
              className="border p-1 rounded w-full"
              min={1}
            />
          </label>

          <label>
            Capacité
            <input
              type="number"
              name="capacity"
              value={form.capacity}
              onChange={onFormChange}
              className="border p-1 rounded w-full"
              min={0}
            />
          </label>

          <label>
            Mode
            <select
              name="booking_mode"
              value={form.booking_mode}
              onChange={onFormChange}
              className="border p-1 rounded w-full"
            >
              <option value="allow">Ouvert</option>
              <option value="admin_only">Admin seulement</option>
            </select>
          </label>

          <div>
            <p className="font-medium">Jours (Dimanche exclu)</p>
            <div className="flex flex-wrap gap-3 mt-1">
              {[2, 3, 4, 5, 6, 7].map((d) => (
                <label key={d} className="flex items-center gap-1">
                  <input
                    type="checkbox"
                    name="days"
                    value={d}
                    checked={form.days.includes(d)}
                    onChange={onFormChange}
                  />
                  {DOW_LABEL[d]}
                </label>
              ))}
            </div>
          </div>

          <label>
            Statut
            <select
              name="status"
              value={form.status}
              onChange={onFormChange}
              className="border p-1 rounded w-full"
            >
              <option value="active">active</option>
              <option value="cancelled">cancelled</option>
            </select>
          </label>
        </div>

        <div className="mt-4 flex gap-3">
          <button
            onClick={handleSave}
            className="px-4 py-2 bg-blue-600 text-white rounded hover:bg-blue-700"
          >
            {editingId ? "Mettre à jour" : "Créer la série"}
          </button>
          {editingId && (
            <button
              onClick={resetForm}
              className="px-4 py-2 bg-gray-200 rounded hover:bg-gray-300"
              type="button"
            >
              Annuler l’édition
            </button>
          )}
        </div>
      </div>

            {/* =====================================================
          Manual day management
          ===================================================== */}
      <div className="bg-white border p-4 rounded shadow mb-6">
        <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
          <div>
            <h3 className="font-semibold text-lg">
              Gestion des journées de cours
            </h3>

            <p className="text-sm text-gray-500 mt-1">
              Annuler, restaurer, déplacer ou créer des séances supplémentaires.
            </p>
          </div>
        </div>

        {/* Source date */}
        <div className="flex flex-wrap items-end gap-3 mb-4">
          <label className="min-w-[220px]">
            <span className="block text-sm font-medium mb-1">
              Date des séances
            </span>

            <input
  type="date"
  value={dayManagementDate}
  disabled={
    dayManagementLoading ||
    dayManagementActionLoading ||
    referenceLoading
  }
  onChange={(e) => {
    setDayManagementDate(e.target.value);
    setDayManagementSessions([]);
    setSelectedDaySessionIds([]);
    setReplacementDate("");
    setLoadedDayDate("");
    setCreateDayMode(false);
    setReferenceDate("");
    setReferenceSessions([]);
    setSelectedReferenceIds([]);
    setReferenceLoaded(false);
  }}
  className="border p-2 rounded w-full"
/>
          </label>

          <button
            type="button"
            onClick={() => loadSessionsForDate()}
            disabled={
  !dayManagementDate ||
  dayManagementLoading ||
  dayManagementActionLoading ||
  referenceLoading
}
            className="px-4 py-2 bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {dayManagementLoading
              ? "Chargement..."
              : "Charger les séances"}
          </button>
        </div>

        {/* Sessions found */}
        {dayManagementSessions.length > 0 && (
          <>
            <div className="border rounded overflow-x-auto">
              <table className="min-w-full">
                <thead className="bg-gray-100">
                  <tr>
                    <th className="p-2 text-center w-12">
                      <input
                        type="checkbox"
                        checked={
                          dayManagementSessions.length > 0 &&
                          selectedDaySessionIds.length ===
                            dayManagementSessions.length
                        }
                        onChange={toggleAllDaySessions}
                      />
                    </th>

                    <th className="p-2 text-left">Cours</th>
                    <th className="p-2 text-left">Heure</th>
                    <th className="p-2 text-left">Durée</th>
                    <th className="p-2 text-left">Statut</th>
                    <th className="p-2 text-left">Type</th>
                    <th className="p-2 text-left">Période académique</th>
                  </tr>
                </thead>

                <tbody>
                  {dayManagementSessions.map((session) => {
                    const selected =
                      selectedDaySessionIds.includes(session.id);

                    return (
                      <tr
                        key={session.id}
                        className={`border-t ${
                          selected ? "bg-blue-50" : ""
                        }`}
                      >
                        <td className="p-2 text-center">
                          <input
                            type="checkbox"
                            checked={selected}
                            onChange={() =>
                              toggleDaySessionSelection(session.id)
                            }
                          />
                        </td>

                        <td className="p-2">
                          {session.courses?.name ||
                            courseNameById.get(session.course_id) ||
                            "—"}
                        </td>

                        <td className="p-2">
                          {session.start_time?.slice(0, 5) || "—"}
                        </td>

                        <td className="p-2">
                          {session.duration_hours}h
                        </td>

                        <td className="p-2">
                          <span
                            className={`px-2 py-1 rounded text-xs ${
                              session.status === "active"
                                ? "bg-green-100 text-green-700"
                                : "bg-red-100 text-red-700"
                            }`}
                          >
                            {session.status === "active"
                              ? "Active"
                              : "Annulée"}
                          </span>
                        </td>

                        <td className="p-2">
                          {session.session_type === "replacement"
                            ? "Remplacement"
                            : session.session_type === "exceptional"
                            ? "Exceptionnelle"
                            : "Normale"}
                        </td>

                        <td className="p-2">
                          {formatDateFrSafe(session.academic_date)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="mt-3 text-sm text-gray-600">
              {selectedDaySessionIds.length} séance(s) sélectionnée(s)
            </div>

            {/* Cancel / restore */}
            <div className="flex flex-wrap gap-2 mt-3">
              <button
                type="button"
                onClick={() =>
                  handleBulkSessionStatus("cancelled")
                }
                disabled={
                  !selectedDaySessionIds.length ||
                  dayManagementActionLoading
                }
                className="px-4 py-2 bg-red-600 text-white rounded hover:bg-red-700 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Annuler la sélection
              </button>

              <button
                type="button"
                onClick={() =>
                  handleBulkSessionStatus("active")
                }
                disabled={
                  !selectedDaySessionIds.length ||
                  dayManagementActionLoading
                }
                className="px-4 py-2 bg-green-600 text-white rounded hover:bg-green-700 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Restaurer la sélection
              </button>
            </div>

            {/* Reproduction */}
            <div className="mt-5 pt-4 border-t">
              <h4 className="font-semibold mb-1">
  Reproduire les séances du{" "}
  {formatDateFrSafe(dayManagementDate)}
</h4>

<p className="text-sm text-gray-500 mb-3">
  Sélectionnez les séances à déplacer ou à copier vers une
  nouvelle date.
</p>

              <div className="flex flex-wrap items-end gap-3">
                <label className="min-w-[220px]">
                  <span className="block text-sm font-medium mb-1">
                    Nouvelle date
                  </span>

                  <input
                    type="date"
                    value={replacementDate}
                    onChange={(e) =>
                      setReplacementDate(e.target.value)
                    }
                    className="border p-2 rounded w-full"
                  />
                </label>

                <button
  type="button"
  onClick={handleReproduceSessions}
  disabled={
    !selectedDaySessionIds.length ||
    !replacementDate ||
    dayManagementActionLoading
  }
  className="px-4 py-2 bg-purple-600 text-white rounded hover:bg-purple-700 disabled:opacity-50 disabled:cursor-not-allowed"
>
  {dayManagementActionLoading
    ? "Traitement..."
    : "Créer un remplacement"}
</button>

<button
  type="button"
  onClick={handleAddExtraSessions}
  disabled={
    !selectedDaySessionIds.length ||
    !replacementDate ||
    dayManagementActionLoading
  }
  className="px-4 py-2 bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed"
>
  {dayManagementActionLoading
    ? "Traitement..."
    : "Créer des séances supplémentaires"}
</button>
              </div>

              <div className="text-xs text-gray-500 mt-3 space-y-1">
  <p>
    <strong>Remplacement :</strong> les séances d'origine
    doivent être annulées. Leur date académique est conservée.
  </p>

  <p>
    <strong>Séances supplémentaires :</strong> les séances
    d'origine restent inchangées. Les nouvelles séances
    comptent pour leur propre date académique.
  </p>

  <p>
    Dans les deux cas, les groupes d'élèves sont conservés.
  </p>
</div>
            </div>
          </>
        )}

        {!dayManagementLoading &&
  dayManagementDate &&
  dayManagementSessions.length === 0 && (
    <div className="mt-4">

      {loadedDayDate !== dayManagementDate ? (
        <p className="text-sm text-gray-500">
          Chargez cette date pour afficher les séances disponibles.
        </p>
      ) : (
        <div className="border rounded-lg bg-gray-50 p-4">

          <p className="font-medium text-gray-700">
            Aucune séance prévue pour le{" "}
            {formatDateFrSafe(dayManagementDate)}.
          </p>

          {!createDayMode && (
            <button
              type="button"
              onClick={() => setCreateDayMode(true)}
              disabled={dayManagementActionLoading}
              className="mt-3 px-4 py-2 bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-50"
            >
              + Créer une journée de cours
            </button>
          )}

          {createDayMode && (
            <div className="mt-4 pt-4 border-t">

              <h4 className="font-semibold text-lg mb-1">
                Créer la journée du{" "}
                {formatDateFrSafe(dayManagementDate)}
              </h4>

              <p className="text-sm text-gray-500 mb-4">
                Choisissez une journée existante comme modèle.
                Les séances d'origine resteront inchangées.
              </p>

              <div className="flex flex-wrap items-end gap-3">

                <label className="min-w-[220px]">
                  <span className="block text-sm font-medium mb-1">
                    Date de référence
                  </span>

                  <input
                    type="date"
                    value={referenceDate}
                    disabled={
                      referenceLoading ||
                      dayManagementActionLoading
                    }
                    onChange={(e) => {
                      setReferenceDate(e.target.value);
                      setReferenceSessions([]);
                      setSelectedReferenceIds([]);
                      setReferenceLoaded(false);
                    }}
                    className="border p-2 rounded w-full"
                  />
                </label>

                <button
                  type="button"
                  onClick={loadReferenceSessions}
                  disabled={
                    !referenceDate ||
                    referenceDate === dayManagementDate ||
                    referenceLoading ||
                    dayManagementActionLoading
                  }
                  className="px-4 py-2 bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {referenceLoading
                    ? "Chargement..."
                    : "Charger les séances"}
                </button>

              </div>

              {referenceLoaded &&
                referenceSessions.length === 0 && (
                  <p className="text-sm text-orange-600 mt-3">
                    Aucune séance active à cette date.
                    Veuillez choisir une autre date de référence.
                  </p>
                )}

              {referenceSessions.length > 0 && (
                <>
                  <div className="border rounded overflow-x-auto mt-4">

                    <table className="min-w-full bg-white">

                      <thead className="bg-gray-100">
                        <tr>
                          <th className="p-2 text-center w-12">
                            <input
                              type="checkbox"
                              disabled={dayManagementActionLoading}
                              checked={
                                selectedReferenceIds.length ===
                                referenceSessions.length
                              }
                              onChange={() =>
                                setSelectedReferenceIds(
                                  selectedReferenceIds.length ===
                                  referenceSessions.length
                                    ? []
                                    : referenceSessions.map(
                                        (session) => session.id
                                      )
                                )
                              }
                            />
                          </th>

                          <th className="p-2 text-left">Cours</th>
                          <th className="p-2 text-left">Heure</th>
                          <th className="p-2 text-left">Durée</th>
                          <th className="p-2 text-left">Capacité</th>
                        </tr>
                      </thead>

                      <tbody>
                        {referenceSessions.map((session) => (
                          <tr
                            key={session.id}
                            className={`border-t ${
                              selectedReferenceIds.includes(session.id)
                                ? "bg-blue-50"
                                : ""
                            }`}
                          >
                            <td className="p-2 text-center">
                              <input
                                type="checkbox"
                                disabled={dayManagementActionLoading}
                                checked={selectedReferenceIds.includes(
                                  session.id
                                )}
                                onChange={() =>
                                  setSelectedReferenceIds((current) =>
                                    current.includes(session.id)
                                      ? current.filter(
                                          (id) => id !== session.id
                                        )
                                      : [...current, session.id]
                                  )
                                }
                              />
                            </td>

                            <td className="p-2">
                              {session.courses?.name ||
                                courseNameById.get(session.course_id) ||
                                "—"}
                            </td>

                            <td className="p-2">
                              {session.start_time?.slice(0, 5)}
                            </td>

                            <td className="p-2">
                              {session.duration_hours}h
                            </td>

                            <td className="p-2">
                              {session.capacity}
                            </td>
                          </tr>
                        ))}
                      </tbody>

                    </table>

                  </div>

                  <p className="text-sm text-gray-600 mt-3">
                    {selectedReferenceIds.length} séance(s)
                    sélectionnée(s)
                  </p>
                </>
              )}

              <div className="flex flex-wrap gap-3 mt-4">

                <button
                  type="button"
                  onClick={handleAddExtraSessions}
                  disabled={
                    !referenceLoaded ||
                    !selectedReferenceIds.length ||
                    referenceLoading ||
                    dayManagementActionLoading
                  }
                  className="px-4 py-2 bg-green-600 text-white rounded hover:bg-green-700 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {dayManagementActionLoading
                    ? "Création en cours..."
                    : `Créer les ${selectedReferenceIds.length} séance(s) du ${formatDateFrSafe(
                        dayManagementDate
                      )}`}
                </button>

                <button
                  type="button"
                  disabled={
                    referenceLoading ||
                    dayManagementActionLoading
                  }
                  onClick={() => {
                    setCreateDayMode(false);
                    setReferenceDate("");
                    setReferenceSessions([]);
                    setSelectedReferenceIds([]);
                    setReferenceLoaded(false);
                  }}
                  className="px-4 py-2 bg-gray-200 rounded hover:bg-gray-300 disabled:opacity-50"
                >
                  Annuler
                </button>

              </div>

            </div>
          )}

        </div>
      )}
    </div>
  )}
      </div>

      {/* Series list */}
<div className="flex flex-wrap items-end justify-between gap-3 mb-3">
  <h3 className="text-lg font-semibold">Séries existantes</h3>

  <div>
    <label className="block text-sm font-medium mb-1">
      Année académique
    </label>

    <select
      value={schoolYearFilter}
      onChange={(e) => setSchoolYearFilter(e.target.value)}
      className="border rounded px-3 py-2 text-sm bg-white"
    >
      <option value="">Toutes les années</option>

      {availableSchoolYears.map((year) => (
        <option key={year} value={year}>
          {year}
        </option>
      ))}
    </select>
  </div>
</div>

<table className="min-w-full bg-white border border-gray-200 shadow-sm rounded-lg">
        <thead className="bg-gray-100">
          <tr>
            <th className="px-2 py-1 text-left">Cours</th>
            <th className="px-2 py-1 text-left">Jours</th>
            <th className="px-2 py-1">Début</th>
            <th className="px-2 py-1">Fin</th>
            <th className="px-2 py-1">Heure</th>
            <th className="px-2 py-1">Durée</th>
            <th className="px-2 py-1">Capacité</th>
            <th className="px-2 py-1">Mode</th>
            <th className="px-2 py-1">Statut</th>
            <th className="px-2 py-1">Actions</th>
          </tr>
        </thead>
        <tbody>
          {filteredSeries.map((row) => {
            const isOpen = !!expanded[row.id];
            const courseName = row.courses?.name || courseNameById.get(row.course_id) || "—";
            return (
              <FragmentRow
                key={row.id}
                row={row}
                isOpen={isOpen}
                courseName={courseName}
                onRowClick={() => onRowClick(row)}
                onEdit={(e) => startEditing(row, e)}
                onDelete={(e) => handleDelete(row, e)}
                sessions={sessionsBySeries[row.id] || []}
                onCancelSession={(sid, e) => cancelSession(sid, row.id, e)}
                onRestoreSession={(sid, e) => restoreSession(sid, row.id, e)}  
              />
            );
          })}
          {filteredSeries.length === 0 && (
            <tr>
              <td colSpan={10} className="text-center py-4 text-gray-500">
                Aucune série trouvée.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function FragmentRow({
  row,
  isOpen,
  courseName,
  onRowClick,
  onEdit,
  onDelete,
  sessions,
  onCancelSession,
  onRestoreSession,
}) {
  // Local hover state (per row)
  const [hoveredId, setHoveredId] = useState(null);
  const [studentsBySession, setStudentsBySession] = useState({}); // { [sessionId]: string[] }

  async function loadStudents(sessionId) {
    if (studentsBySession[sessionId]) return; // cache
    const { data, error } = await supabase
      .from("enrollments")
      .select("profiles(first_name, last_name)")
      .eq("session_id", sessionId)
      .eq("status", "active");

    if (error) {
      console.error("Error fetching enrolled students:", error.message);
      setStudentsBySession((m) => ({ ...m, [sessionId]: [] }));
      return;
    }

    const names = (data || []).map((d) => {
      const fn = d?.profiles?.first_name || "";
      const ln = d?.profiles?.last_name || "";
      return `${fn} ${ln}`.trim();
    });

    setStudentsBySession((m) => ({ ...m, [sessionId]: names }));
  }

  return (
    <>
      <tr
  className={`border-t cursor-pointer relative hover:bg-gray-50 ${isOpen ? "bg-gray-50" : ""}`}
  onClick={onRowClick}
  onMouseEnter={async () => {
    setHoveredId(row.id);
    // Load enrolled students for this whole series (all sessions)
    const { data, error } = await supabase
  .from("enrollments")
  .select(`
    profile_id,
    profiles (
      id,
      first_name,
      last_name,
      full_name
    )
  `)
  .in(
    "session_id",
    (
      await supabase
        .from("sessions")
        .select("id")
        .eq("course_id", row.course_id)
        .eq("start_time", row.start_time)
        .in("day_of_week", row.days_of_week || [])
        .neq("status", "cancelled")
    ).data?.map((r) => r.id) || []
  )
  .eq("status", "active");

if (!error && data) {
  setStudentsBySession((prev) => ({
    ...prev,
    [row.id]: data.map((d) => ({
      id: d.profiles?.id || d.profile_id, // ✅ keep a valid uuid here
      name:
        d.profiles?.full_name ||
        `${d.profiles?.first_name || ""} ${d.profiles?.last_name || ""}`.trim() ||
        "Nom inconnu",
    })),
  }));
}

}}
  onMouseLeave={() => setHoveredId(null)}
>

        <td className="px-2 py-2 relative group">
  {courseName}
  

  {hoveredId === row.id && studentsBySession[row.id]?.length > 0 && (
    <div
      className="absolute left-1/2 -translate-x-1/2 bottom-full mb-2 bg-white border border-gray-200 shadow-xl rounded-lg p-3 text-sm z-50 w-64
                 animate-fade-in"
    >
      {/* Decorative arrow */}
      <div className="absolute left-1/2 top-full -translate-x-1/2 w-0 h-0 border-x-8 border-x-transparent border-t-8 border-t-white drop-shadow"></div>

      <p className="font-semibold text-gray-800 border-b pb-1 mb-2 text-center">
        👥 Élèves inscrits ({studentsBySession[row.id].length})
      </p>

      <ul className="list-none pl-0 text-gray-700 space-y-1 max-h-40 overflow-y-auto">
  {studentsBySession[row.id].map((student, i) => (
    <li
      key={i}
      className="bg-gray-50 hover:bg-blue-100 rounded-md px-2 py-1 transition-colors cursor-pointer text-sm text-center"
      onClick={(e) => {
        e.stopPropagation();
        const uid = student.id;
        if (!uid) {
          alert("Profil introuvable pour cet élève.");
          return;
        }
        window.dispatchEvent(
          new CustomEvent("openUserProfile", { detail: { id: uid } })
        );
      }}
    >
      {student.name}
    </li>
  ))}
</ul>

    </div>
  )}
</td>


        <td className="px-2 py-2">{(row.days_of_week || []).map((d) => DOW_SHORT[d]).join(", ")}</td>
        <td className="px-2 py-2">{formatDateFrSafe(row.start_date)}</td>
        <td className="px-2 py-2">{formatDateFrSafe(row.end_date)}</td>
        <td className="px-2 py-2">{row.start_time}</td>
        <td className="px-2 py-2">{row.duration_hours}h</td>
        <td className="px-2 py-2">{row.capacity_remaining ?? row.capacity}</td>
        <td className="px-2 py-2">{row.booking_mode}</td>
        <td className="px-2 py-2">
          <span
            className={`px-2 py-1 rounded text-xs ${
              row.status === "active" ? "bg-green-100 text-green-700" : "bg-red-100 text-red-700"
            }`}
          >
            {row.status}
          </span>
        </td>
        <td className="px-2 py-2" onClick={(e) => e.stopPropagation()}>
          <div className="flex gap-2">
            <button className="px-2 py-1 bg-yellow-500 text-white rounded" onClick={onEdit}>
              Modifier
            </button>
            <button className="px-2 py-1 bg-red-600 text-white rounded" onClick={onDelete}>
              Supprimer
            </button>
          </div>
        </td>
      </tr>

      {isOpen && (
        <tr>
          <td colSpan={10} className="bg-gray-50 px-2 py-3">
            <h4 className="font-semibold mb-2">Séances générées</h4>
            <table className="min-w-full border">
              <thead className="bg-gray-100 text-left">
                <tr>
                  <th className="p-2">Date</th>
                  <th className="p-2">Heure</th>
                  <th className="p-2">Durée</th>
                  <th className="p-2">Mode</th>
                  <th className="p-2">Type</th>
                  <th className="p-2">Statut</th>
                  <th className="p-2">Action</th>
                </tr>
              </thead>
              <tbody>
                {sessions.map((s) => (
                  <tr
                    key={s.id}
                    className="border-b relative"
                    onMouseEnter={async () => {
                      setHoveredId(s.id);
                      await loadStudents(s.id);
                    }}
                    onMouseLeave={() => setHoveredId(null)}
                  >
                    <td className="p-2 relative">
                      {formatDateFrSafe(s.start_date)}

                      {/* Tooltip */}
                      {hoveredId === s.id && (studentsBySession[s.id]?.length ?? 0) > 0 && (
                        <div className="absolute left-0 top-full mt-1 bg-white border shadow-lg rounded p-2 text-xs z-50 w-56">
                          <p className="font-semibold text-gray-700 mb-1">Élèves inscrits :</p>
                          <ul className="list-none pl-0 text-gray-700 space-y-1 max-h-40 overflow-y-auto">
  {studentsBySession[s.id]?.map((student, i) => (
  <li
    key={i}
    className="bg-gray-50 hover:bg-blue-100 rounded-md px-2 py-1 transition-colors cursor-pointer text-sm text-center"
    onClick={(e) => {
      e.stopPropagation();
      window.dispatchEvent(
        new CustomEvent("openUserProfile", { detail: { id: student.id } })
      );
    }}
  >
    {student.name}
  </li>
))}

</ul>


                        </div>
                      )}
                    </td>

                    <td className="p-2">{s.start_time}</td>
                    <td className="p-2">{s.duration_hours}h</td>
                    <td className="p-2">{s.booking_mode}</td>
                    <td className="p-2">
  {s.session_type === "replacement" ? (
    <div>
      <span className="px-2 py-1 rounded text-xs bg-purple-100 text-purple-700">
        Remplacement
      </span>

      {s.academic_date &&
        s.academic_date !== s.start_date && (
          <div className="text-xs text-gray-500 mt-1">
            Compte pour le{" "}
            {formatDateFrSafe(s.academic_date)}
          </div>
        )}
    </div>
  ) : s.session_type === "exceptional" ? (
    <span className="px-2 py-1 rounded text-xs bg-orange-100 text-orange-700">
      Exceptionnelle
    </span>
  ) : (
    <span className="text-xs text-gray-500">
      Normale
    </span>
  )}
</td>
                    <td className="p-2">
                      <span
                        className={`px-2 py-1 rounded text-xs ${
                          s.status === "active" ? "bg-green-100 text-green-700" : "bg-red-100 text-red-700"
                        }`}
                      >
                        {s.status}
                      </span>
                    </td>
                    <td className="p-2">
                      {s.status === "active" && (
                        <button
                          onClick={(e) => onCancelSession(s.id, e)}
                          className="px-2 py-1 bg-red-500 text-white rounded"
                        >
                          Annuler
                        </button>
                      )}
                      {s.status === "cancelled" && (
                        <button
                          onClick={(e) => onRestoreSession(s.id, e)}
                          className="px-2 py-1 bg-green-600 text-white rounded hover:bg-green-700"
                        >
                          Restaurer
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                {sessions.length === 0 && (
                  <tr>
                    <td colSpan={7} className="p-3 text-gray-500 text-center">
                      Aucune séance dans cette plage.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </td>
        </tr>
      )}
    </>
  );
}
