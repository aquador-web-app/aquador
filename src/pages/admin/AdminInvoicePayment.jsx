// src/pages/Admin/AdminInvoicePayment.jsx
import React, { useEffect, useRef, useState } from "react";
  import { supabase } from "../../lib/supabaseClient";
  import { formatCurrencyUSD, formatDateFrSafe, formatMonth } from "../../lib/dateUtils";
  import { useGlobalAlert } from "../../components/GlobalAlert";
  import HoverOverlay from "../../components/HoverOverlay";
  import PaymentPage from "../../components/payments/PaymentPage";

  function sanitizeName(name) {
  return String(name || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9_-]/g, "-")
    .replace(/-+/g, "-")
    .toLowerCase();
}

  export default function AdminInvoicePayment({ onPaymentChange }) {
    const [invoices, setInvoices] = useState([]);
    const [selectedInvoiceId, setSelectedInvoiceId] = useState("");
    const [amount, setAmount] = useState("");
    const [method, setMethod] = useState("cash");
    const [notes, setNotes] = useState("");

const [hasAdvancePayment, setHasAdvancePayment] = useState(false);
const [advanceAllocations, setAdvanceAllocations] = useState([
  {
    targetMonth: "",
    category: "natation",
    amount: "",
  },
]);

const [loading, setLoading] = useState(false);
    const [stripePaymentOpen, setStripePaymentOpen] = useState(false);
const [stripeInvoice, setStripeInvoice] = useState(null);
const [stripeUser, setStripeUser] = useState(null);
    const { showAlert, showConfirm } = useGlobalAlert();

    // payments
    const [payments, setPayments] = useState([]);
    const [pendingPayments, setPendingPayments] = useState([]);
    const [page, setPage] = useState(1);
    const [totalPages, setTotalPages] = useState(1);
    const pageSize = 10;
    const [proofUrl, setProofUrl] = useState(null);
const [uploadingProof, setUploadingProof] = useState(false);
const proofInputRef = useRef(null);
    // Hover overlays
const expectedCardRef = useRef(null);
const [expectedHovered, setExpectedHovered] = useState(false);

const currentCardRef = useRef(null);
const [currentHovered, setCurrentHovered] = useState(false);

const unpaidCardRef = useRef(null);
const [unpaidHovered, setUnpaidHovered] = useState(false);

const revertedCardRef = useRef(null);
const [revertedHovered, setRevertedHovered] = useState(false);

const [revertedDetails, setRevertedDetails] = useState([]); // [{ id, name, invoiceNo, amount }]

const [regCollectedDetails, setRegCollectedDetails] = useState([]); // [{ id, name, amount }]
const [regUnpaidDetails, setRegUnpaidDetails] = useState([]);       // [{ id, name, amount }]



    // ✅ LIVE month-to-date summary
const [summary, setSummary] = useState({
  monthKey: "",
  expectedTotal: 0,
  expectedCount: 0,
  currentTotal: 0,
  currentCount: 0, // ✅ add this
  unpaidTotal: 0,
  unpaidCount: 0,
  regCollectedTotal: 0, // ✅ NEW: registration fees collected MTD
  regUnpaidTotal: 0,    // ✅ NEW: registration fees unpaid (still due) for current month
  revertedTotal: 0,
  revertedCount: 0,
});

// ✅ hover details (like AdminDashboard)
const [expectedDetails, setExpectedDetails] = useState([]); // [{ id, name, plan, price }]
const [currentDetails, setCurrentDetails] = useState([]);  // [{ id, name, amount }]
const [unpaidDetails, setUnpaidDetails] = useState([]);    // [{ id, name, remaining }]




const toMonthInputValue = (date = new Date()) => {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  return `${y}-${m}`; // for <input type="month" />
};

const getMaxSelectableLiveMonth = () => {
  const today = new Date();
  const maxDate = new Date(today);

  if (today.getDate() >= 25) {
    maxDate.setMonth(maxDate.getMonth() + 1);
  }

  return toMonthInputValue(maxDate);
};

const monthKeyFromInput = (monthInput) => {
  if (!monthInput) return "";
  return `${monthInput}-01`; // "YYYY-MM-01"
};

const [selectedLiveMonth, setSelectedLiveMonth] = useState(toMonthInputValue());


const getMonthBoundaries = (monthInput) => {
  const [year, month] = String(monthInput || toMonthInputValue())
    .split("-")
    .map(Number);

  const monthStart = new Date(year, month - 1, 1);
  const nextMonthStart = new Date(year, month, 1);

  const toYMD = (d) => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  };

  return {
    monthKey: `${year}-${String(month).padStart(2, "0")}-01`,
    startYMD: toYMD(monthStart),
    nextStartYMD: toYMD(nextMonthStart),
  };
};


    // filters
    const [profiles, setProfiles] = useState([]);
    const [selectedProfileId, setSelectedProfileId] = useState("");
    const [searchTerm, setSearchTerm] = useState("");

    // role of logged user
    const [role, setRole] = useState(null);

    const filteredProfiles = profiles.filter((p) =>
      p.full_name.toLowerCase().includes(searchTerm.toLowerCase())
    );

    

    // ----------------- INIT -----------------
    useEffect(() => {
  (async () => {
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (user) {
      const { data: profile } = await supabase
        .from("profiles")
        .select("role")
        .eq("id", user.id)
        .single();

      if (profile) setRole(profile.role);
    }

    await Promise.all([
      fetchInvoices(),
      fetchProfiles(),
      fetchPendingPayments(),
      fetchPayments(),
    ]);

  })();
}, []);

useEffect(() => {
  if (!selectedLiveMonth) return;
  refreshLiveSummary(selectedLiveMonth);
}, [selectedLiveMonth]);

    // ----------------- FETCHES -----------------
    async function fetchInvoices() {
  const { data, error } = await supabase
    .from("invoices")
    .select("id, full_name, total, paid_total, status, due_date, month, signup_type")
    .neq("status", "paid");

  if (!error) {
    const filtered = (data || []).filter((inv) => Number(inv.total || 0) > 0);

    const sorted = filtered.sort((a, b) => {
      const nameCompare = String(a.full_name || "").localeCompare(
        String(b.full_name || ""),
        "fr",
        { sensitivity: "base" }
      );
      if (nameCompare !== 0) return nameCompare;

      const monthCompare = String(b.month || "").localeCompare(String(a.month || ""));
      if (monthCompare !== 0) return monthCompare;

      const dueA = new Date(a.due_date || 0).getTime();
      const dueB = new Date(b.due_date || 0).getTime();
      return dueB - dueA;
    });

    setInvoices(sorted);
  }
}
  

    async function fetchProfiles() {
      const { data, error } = await supabase
        .from("profiles_with_unpaid")
        .select("id, full_name")
        .order("full_name");
      if (!error) setProfiles(data);
    }

    async function fetchPayments() {
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;

  let query = supabase
    .from("payments")
    .select(
  "id, invoice_id, amount, method, notes, paid_at, stripe_payment_intent, status, invoices(full_name, invoice_no, proof_url)",
  { count: "exact" }
)
    .eq("approved", true) // ✅ ONLY approved payments
    .order("paid_at", { ascending: false })
    .range(from, to);

  if (selectedProfileId) {
    query = query.eq("invoices.user_id", selectedProfileId);
  }

  const { data, error, count } = await query;

  if (!error) {
    setPayments(data || []);
    setTotalPages(Math.ceil((count || 0) / pageSize));
  }
}

async function refreshLiveSummary(monthInput = selectedLiveMonth) {
  await Promise.all([
    fetchExpectedRevenueLive(monthInput),
    fetchCurrentRevenueLive(monthInput),
    fetchUnpaidRevenueLive(monthInput),
    fetchRevertedPaymentsLive(monthInput),
  ]);
}


    async function fetchPendingPayments() {
      const { data, error } = await supabase
        .from("payments")
        .select(
          "id, invoice_id, amount, method, notes, paid_at, approved, invoices(full_name, invoice_no, proof_url)"
        )
        .in("method", ["cash", "transfer"])
        .eq("approved", false)
        .order("paid_at", { ascending: false });
      if (!error) setPendingPayments(data || []);
    }

    useEffect(() => {
      fetchPayments();
    }, [page, selectedProfileId]);

    useEffect(() => {
  const saved = localStorage.getItem("admin_payment_proof_url");
  if (saved) setProofUrl(saved);
}, []);

useEffect(() => {
  if (proofUrl) localStorage.setItem("admin_payment_proof_url", proofUrl);
  else localStorage.removeItem("admin_payment_proof_url");
}, [proofUrl]);


async function handleProofPick(file) {
  if (!file) return;

  if (!selectedInvoiceId) {
  showAlert("Veuillez d’abord sélectionner une facture.");
  return;
}

  setUploadingProof(true);
  setProofUrl(null);

  try {
    const invoice = invoices.find((inv) => inv.id === selectedInvoiceId);
    const ext = file.name.split(".").pop();
    const cleanName = sanitizeName(invoice?.full_name || "unknown");
    const path = `proofs/${cleanName}_${Date.now()}.${ext}`;

    const { error: uploadErr } = await supabase.storage
      .from("documents")
      .upload(path, file, { upsert: true });

    if (uploadErr) throw uploadErr;

    const { data: pub } = supabase.storage.from("documents").getPublicUrl(path);
    setProofUrl(pub?.publicUrl || null);
  } catch (err) {
    console.error("Proof upload error:", err);
    showAlert("Erreur lors du téléversement de la preuve.");
  } finally {
    setUploadingProof(false);
  }
}

async function openStripePayment() {
  if (!selectedInvoiceId) {
    return showAlert("Veuillez choisir une facture.");
  }

  const invoice = invoices.find(
    (inv) => inv.id === selectedInvoiceId
  );

  if (!invoice) {
    return showAlert("Facture introuvable.");
  }

  const remaining =
    Number(invoice.total || 0) -
    Number(invoice.paid_total || 0);

  if (remaining <= 0) {
    return showAlert("Cette facture est déjà payée.");
  }

  try {
    // Get the invoice user directly from DB because the current
    // invoices list does not load user_id/email.
    const { data: fullInvoice, error: invoiceErr } =
      await supabase
        .from("invoices")
        .select("id, user_id, full_name, total, paid_total")
        .eq("id", invoice.id)
        .single();

    if (invoiceErr) throw invoiceErr;

    let userForStripe = {
      id: fullInvoice.user_id || null,
      email: null,
    };

    if (fullInvoice.user_id) {
      const { data: profile, error: profileErr } =
        await supabase
          .from("profiles")
          .select("id, email")
          .eq("id", fullInvoice.user_id)
          .maybeSingle();

      if (profileErr) {
        console.warn(
          "Could not load Stripe customer email:",
          profileErr
        );
      }

      if (profile) {
        userForStripe = {
          id: profile.id,
          email: profile.email || null,
        };
      }
    }

    setStripeInvoice({
      ...fullInvoice,
      remaining,
    });

    setStripeUser(userForStripe);
    setStripePaymentOpen(true);
  } catch (err) {
    console.error("openStripePayment error:", err);
    showAlert(
      "Erreur lors de l'ouverture du paiement par carte : " +
        err.message
    );
  }
}

// ----------------- ADVANCE PAYMENT HELPERS -----------------

const advanceTotal = advanceAllocations.reduce(
  (sum, row) => sum + Number(row.amount || 0),
  0
);

const currentInvoiceAllocation = Math.max(
  0,
  Number(amount || 0) - advanceTotal
);

function updateAdvanceAllocation(index, field, value) {
  setAdvanceAllocations((prev) =>
    prev.map((row, i) =>
      i === index
        ? {
            ...row,
            [field]: value,
          }
        : row
    )
  );
}

function addAdvanceAllocation() {
  setAdvanceAllocations((prev) => [
    ...prev,
    {
      targetMonth: "",
      category: "natation",
      amount: "",
    },
  ]);
}

function removeAdvanceAllocation(index) {
  setAdvanceAllocations((prev) => {
    if (prev.length === 1) {
      return [
        {
          targetMonth: "",
          category: "natation",
          amount: "",
        },
      ];
    }

    return prev.filter((_, i) => i !== index);
  });
}

function resetAdvancePaymentForm() {
  setHasAdvancePayment(false);
  setAdvanceAllocations([
    {
      targetMonth: "",
      category: "natation",
      amount: "",
    },
  ]);
}

    // ----------------- HANDLE PAYMENT -----------------
    async function handlePayment() {
  if (!selectedInvoiceId) {
    return showAlert("Veuillez choisir une facture.");
  }

  // Card payments continue through Stripe only.
  if (method === "card") {
    await openStripePayment();
    return;
  }

  if (!amount || Number(amount) <= 0) {
    return showAlert("Veuillez entrer un montant valide.");
  }

  const invoice = invoices.find(
    (inv) => inv.id === selectedInvoiceId
  );

  if (!invoice) {
    return showAlert("Facture introuvable.");
  }

  if (method === "transfer" && !proofUrl) {
    return showAlert("Veuillez joindre une preuve de virement.");
  }

  const validAdvanceAllocations = hasAdvancePayment
    ? advanceAllocations.filter(
        (row) =>
          row.targetMonth &&
          Number(row.amount || 0) > 0
      )
    : [];

  if (hasAdvancePayment) {
    if (validAdvanceAllocations.length === 0) {
      return showAlert(
        "Veuillez ajouter au moins un mois de paiement anticipé."
      );
    }

    if (
      validAdvanceAllocations.length !==
      advanceAllocations.length
    ) {
      return showAlert(
        "Veuillez compléter le mois et le montant de chaque paiement anticipé."
      );
    }

    const invoiceMonth = String(invoice.month || "").slice(0, 7);

    for (const row of validAdvanceAllocations) {
      if (row.targetMonth <= invoiceMonth) {
        return showAlert(
          "Chaque paiement anticipé doit viser un mois postérieur à celui de la facture sélectionnée."
        );
      }
    }

    if (advanceTotal > Number(amount)) {
      return showAlert(
        "Le total des paiements anticipés ne peut pas dépasser le montant reçu."
      );
    }

    const duplicateKeys = validAdvanceAllocations.map(
      (row) => `${row.targetMonth}|${row.category}`
    );

    if (new Set(duplicateKeys).size !== duplicateKeys.length) {
      return showAlert(
        "Le même mois et la même catégorie ne peuvent pas être ajoutés deux fois."
      );
    }
  }

  setLoading(true);

  try {
    const isPending =
      (method === "cash" || method === "transfer") &&
      role !== "admin";

    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      throw new Error("Utilisateur connecté introuvable.");
    }

    /*
     * Create ONE real payment and retrieve its UUID.
     */
    const { data: insertedPayment, error: payError } =
      await supabase
        .from("payments")
        .insert([
          {
            invoice_id: selectedInvoiceId,
            amount: Number(amount),
            method,
            notes,
            paid_at: new Date().toISOString(),
            approved: !isPending,
            created_by: user.id,
            role,
          },
        ])
        .select("id")
        .single();

    if (payError) throw payError;

    if (!insertedPayment?.id) {
      throw new Error(
        "Le paiement a été créé mais son identifiant est introuvable."
      );
    }

    const paymentId = insertedPayment.id;

    /*
     * Store/apply future allocations.
     */
    if (hasAdvancePayment) {
      for (const allocation of validAdvanceAllocations) {
        const targetDate =
          `${allocation.targetMonth}-01`;

        if (isPending) {
          /*
           * Assistant payment:
           * store instructions only until admin approval.
           */
          const { error: allocationErr } =
            await supabase.rpc(
              "create_pending_advance_allocation",
              {
                p_payment_id: paymentId,
                p_target_month: targetDate,
                p_amount: Number(allocation.amount),
                p_category: allocation.category || null,
              }
            );

          if (allocationErr) throw allocationErr;
        } else {
          /*
           * Admin payment:
           * approved immediately, so reserve now.
           */
          const { error: allocationErr } =
            await supabase.rpc(
              "allocate_advance_payment",
              {
                p_payment_id: paymentId,
                p_target_month: targetDate,
                p_amount: Number(allocation.amount),
                p_category: allocation.category || null,
                p_reason:
                  `Paiement anticipé - ${allocation.targetMonth}`,
              }
            );

          if (allocationErr) throw allocationErr;
        }
      }
    }

    /*
     * Save transfer proof.
     */
    if (method === "transfer" && proofUrl) {
      const { error: proofErr } = await supabase
        .from("invoices")
        .update({ proof_url: proofUrl })
        .eq("id", selectedInvoiceId);

      if (proofErr) throw proofErr;
    }

    /*
     * Do NOT manually add payment.amount to paid_total anymore.
     *
     * The database must calculate the invoice after reservations
     * have been created.
     */
    let updatedInvoiceForOverview = null;

    if (!isPending) {
      const { error: recomputeErr } = await supabase.rpc(
        "recompute_invoice_paid_total",
        {
          p_invoice_id: selectedInvoiceId,
        }
      );

      if (recomputeErr) throw recomputeErr;

      const {
        data: refreshedInvoice,
        error: refreshedInvoiceErr,
      } = await supabase
        .from("invoices")
        .select(
          "id, full_name, total, paid_total, status, signup_type, month, credit"
        )
        .eq("id", selectedInvoiceId)
        .single();

      if (refreshedInvoiceErr) {
        throw refreshedInvoiceErr;
      }

      updatedInvoiceForOverview = refreshedInvoice;
    }

    if (isPending) {
      showAlert(
        hasAdvancePayment
          ? "💸 Paiement soumis pour approbation. Les paiements anticipés seront activés après approbation."
          : "💸 Paiement soumis pour approbation par l’administrateur."
      );
    } else {
      showAlert(
        hasAdvancePayment
          ? "✅ Paiement enregistré et répartition anticipée effectuée !"
          : "✅ Paiement enregistré et approuvé automatiquement !"
      );
    }

    setAmount("");
    setNotes("");
    setSelectedInvoiceId("");
    setProofUrl(null);
    resetAdvancePaymentForm();

    localStorage.removeItem(
      "admin_payment_proof_url"
    );

    if (
      onPaymentChange &&
      !isPending &&
      updatedInvoiceForOverview
    ) {
      onPaymentChange({
        type: "invoice-updated",
        invoice: updatedInvoiceForOverview,
      });
    } else if (onPaymentChange) {
      onPaymentChange();
    }

    Promise.all([
      fetchInvoices(),
      fetchPayments(),
      fetchPendingPayments(),
      refreshLiveSummary(selectedLiveMonth),
    ]).catch((err) => {
      console.error(
        "Post-payment refresh error:",
        err
      );
    });
  } catch (err) {
    console.error("handlePayment error:", err);

    showAlert(
      "Erreur enregistrement paiement: " +
        err.message
    );
  } finally {
    setLoading(false);
  }
}


    // ----------------- APPROVE / REJECT -----------------
    async function approvePayment(id) {
  const confirmed = await showConfirm(
    "Confirmer ce paiement ?"
  );

  if (!confirmed) return;

  try {
    /*
     * Fetch payment + invoice information.
     */
    const { data: payment, error: fetchErr } =
      await supabase
        .from("payments")
        .select(`
          id,
          amount,
          invoice_id,
          approved,
          invoices (
            id,
            full_name,
            total,
            paid_total,
            status,
            signup_type,
            month
          )
        `)
        .eq("id", id)
        .single();

    if (fetchErr) throw fetchErr;

    if (!payment) {
      throw new Error("Paiement introuvable.");
    }

    /*
     * Approve the real payment first.
     */
    const { error: payErr } = await supabase
      .from("payments")
      .update({
        approved: true,
      })
      .eq("id", id);

    if (payErr) throw payErr;

    /*
     * Activate any future allocations that were entered
     * by the assistant while this payment was pending.
     */
    const {
      data: activatedCount,
      error: allocationErr,
    } = await supabase.rpc(
      "activate_pending_advance_allocations",
      {
        p_payment_id: id,
      }
    );

    if (allocationErr) throw allocationErr;

    /*
     * Recalculate the source invoice AFTER future amounts
     * have been removed/reserved.
     */
    const { error: recomputeErr } =
      await supabase.rpc(
        "recompute_invoice_paid_total",
        {
          p_invoice_id: payment.invoice_id,
        }
      );

    if (recomputeErr) throw recomputeErr;

    /*
     * Read the real result from the DB.
     */
    const {
      data: updatedInvoice,
      error: updatedInvoiceErr,
    } = await supabase
      .from("invoices")
      .select(
        "id, full_name, total, paid_total, status, signup_type, month, credit"
      )
      .eq("id", payment.invoice_id)
      .single();

    if (updatedInvoiceErr) {
      throw updatedInvoiceErr;
    }

    await showAlert(
      Number(activatedCount || 0) > 0
        ? `✅ Paiement approuvé. ${activatedCount} paiement(s) anticipé(s) activé(s).`
        : "✅ Paiement approuvé et facture mise à jour !"
    );

    if (onPaymentChange) {
      onPaymentChange({
        type: "invoice-updated",
        invoice: updatedInvoice,
      });
    }

    Promise.all([
      fetchInvoices(),
      fetchPayments(),
      fetchPendingPayments(),
      refreshLiveSummary(selectedLiveMonth),
    ]).catch((err) => {
      console.error(
        "Post-approval refresh error:",
        err
      );
    });
  } catch (err) {
    console.error("approvePayment error:", err);

    await showAlert(
      "❌ Erreur lors de l’approbation : " +
        err.message
    );
  }
}



    async function rejectPayment(id) {
    const confirmed = await showConfirm("Rejeter ce paiement ?");
    if (!confirmed) return;

    try {
      const { error } = await supabase.from("payments").delete().eq("id", id);
if (error) throw error;

await showAlert("🗑️ Paiement rejeté.");
await fetchPendingPayments();
    } catch (err) {
      await showAlert("❌ Erreur rejet : " + err.message);
    }
  }


      // ----------------- REVERT PAYMENT -----------------
    async function handleRevertPayment(paymentId, invoiceId, paymentAmount) {
  const confirmed = await showConfirm(
    "Annuler ce paiement et le remettre en attente d’approbation ?"
  );

  if (!confirmed) return;

  try {
    /*
     * The database owns the reversal logic.
     *
     * It will:
     * - block the operation if reserved credit was already used;
     * - restore unused advance allocations to pending;
     * - cancel the corresponding active reservations;
     * - set the payment back to approved = false;
     * - recompute the source invoice.
     */
    const {
      data: restoredAllocations,
      error: revertErr,
    } = await supabase.rpc(
      "revert_payment_to_pending",
      {
        p_payment_id: paymentId,
      }
    );

    if (revertErr) throw revertErr;

    /*
     * Read the invoice after the database recomputation.
     */
    const {
      data: updatedInvoice,
      error: updatedInvoiceErr,
    } = await supabase
      .from("invoices")
      .select(
        "id, full_name, total, paid_total, status, signup_type, month, credit"
      )
      .eq("id", invoiceId)
      .single();

    if (updatedInvoiceErr) {
      throw updatedInvoiceErr;
    }

    await showAlert(
      Number(restoredAllocations || 0) > 0
        ? `🔄 Paiement remis en attente. ${restoredAllocations} paiement(s) anticipé(s) également remis en attente.`
        : "🔄 Paiement remis en attente d’approbation."
    );

    if (onPaymentChange) {
      onPaymentChange({
        type: "invoice-updated",
        invoice: updatedInvoice,
      });
    }

    Promise.all([
      fetchInvoices(),
      fetchPayments(),
      fetchPendingPayments(),
      refreshLiveSummary(selectedLiveMonth),
    ]).catch((err) => {
      console.error(
        "Post-revert refresh error:",
        err
      );
    });
  } catch (err) {
    console.error("handleRevertPayment error:", err);

    await showAlert(
      "❌ Impossible de remettre le paiement en attente : " +
        err.message
    );
  }
}

async function fetchExpectedRevenueLive(monthInput = selectedLiveMonth) {
  const { monthKey, startYMD, nextStartYMD } = getMonthBoundaries(monthInput);

  const { data: enr, error: enrErr } = await supabase
    .from("enrollments")
    .select("id, plan_id, status, start_date, end_date, override_price, profiles:profile_id(full_name)")
    .lt("start_date", nextStartYMD)
    .or(`end_date.is.null,end_date.gte.${startYMD}`);

  if (enrErr) {
    console.error("fetchExpectedRevenueLive enrollments error:", enrErr);
    return;
  }

  const active = (enr || []).filter((e) => {
    const st = String(e.status || "").toLowerCase();
    return !["cancelled", "canceled", "stopped", "inactive", "abandoned"].includes(st);
  });

  const planIds = [...new Set(active.map((e) => e.plan_id).filter(Boolean))];

  if (active.length === 0 || planIds.length === 0) {
    setExpectedDetails([]);
    setSummary((s) => ({
      ...s,
      monthKey,
      expectedCount: active.length,
      expectedTotal: 0,
    }));
    return;
  }

  const { data: plans, error: planErr } = await supabase
    .from("plans")
    .select("id, name, price")
    .in("id", planIds);

  if (planErr) {
    console.error("fetchExpectedRevenueLive plans error:", planErr);
    return;
  }

  const planById = new Map((plans || []).map((p) => [p.id, p]));

  const details = active
    .map((e) => {
      const plan = planById.get(e.plan_id);
      const priceUsed =
        e.override_price != null
          ? Number(e.override_price)
          : Number(plan?.price || 0);

      return {
        id: e.id,
        name: e.profiles?.full_name || "—",
        plan: plan?.name || "—",
        price: priceUsed,
      };
    })
    .sort((a, b) =>
      (a.name || "").localeCompare(b.name || "", "fr", { sensitivity: "base" })
    );

  setExpectedDetails(details);

  const expectedTotal = details.reduce((sum, r) => sum + Number(r.price || 0), 0);

  setSummary((s) => ({
    ...s,
    monthKey,
    expectedCount: details.length,
    expectedTotal,
  }));
}



async function fetchCurrentRevenueLive(monthInput = selectedLiveMonth) {
  const { monthKey } = getMonthBoundaries(monthInput);

  const { data, error } = await supabase
    .from("invoices")
    .select("id, full_name, status, month, paid_total, description1, amount1, description2, amount2")
    .eq("month", monthKey);

  if (error) {
    console.error("fetchCurrentRevenueLive error:", error);
    return;
  }

  const isReg = (desc) => {
    const d = String(desc || "").toLowerCase();
    return (
      d.includes("frais d'inscription") ||
      d.includes("frais d’inscription") ||
      d.includes("inscription") ||
      d.includes("registration")
    );
  };

  const rows = (data || [])
    .map((inv) => {
      const a1 = Number(inv.amount1 || 0);
      const a2 = Number(inv.amount2 || 0);

      const d1Reg = isReg(inv.description1);
      const d2Reg = isReg(inv.description2);

      const regFee = (d1Reg ? a1 : 0) + (d2Reg ? a2 : 0);
      const courseTotal = (!d1Reg ? a1 : 0) + (!d2Reg ? a2 : 0);
      const paidTotal = Number(inv.paid_total || 0);

      const paidTowardCourse = Math.max(0, paidTotal - regFee);
      const coursePaid = Math.min(courseTotal, paidTowardCourse);
      const regPaid = Math.min(regFee, paidTotal);

      return {
        id: inv.id,
        name: inv.full_name || "—",
        amount: coursePaid,
        courseTotal,
        regPaid,
      };
    })
    .filter((r) => r.courseTotal > 0)
    .filter((r) => r.amount > 0)
    .sort((a, b) =>
      (a.name || "").localeCompare(b.name || "", "fr", { sensitivity: "base" })
    );

  const currentTotal = rows.reduce((sum, r) => sum + Number(r.amount || 0), 0);

  const regCollectedTotal = (data || []).reduce((sum, inv) => {
    const a1 = Number(inv.amount1 || 0);
    const a2 = Number(inv.amount2 || 0);

    const d1Reg = isReg(inv.description1);
    const d2Reg = isReg(inv.description2);

    const regFee = (d1Reg ? a1 : 0) + (d2Reg ? a2 : 0);
    const paidTotal = Number(inv.paid_total || 0);

    return sum + Math.min(regFee, paidTotal);
  }, 0);

  const regRows = (data || [])
    .map((inv) => {
      const a1 = Number(inv.amount1 || 0);
      const a2 = Number(inv.amount2 || 0);

      const d1Reg = isReg(inv.description1);
      const d2Reg = isReg(inv.description2);

      const regFee = (d1Reg ? a1 : 0) + (d2Reg ? a2 : 0);
      const paidTotal = Number(inv.paid_total || 0);

      const regPaid = Math.min(regFee, paidTotal);

      return {
        id: inv.id,
        name: inv.full_name || "—",
        amount: regPaid,
      };
    })
    .filter((r) => r.amount > 0)
    .sort((a, b) =>
      (a.name || "").localeCompare(b.name || "", "fr", { sensitivity: "base" })
    );

  setRegCollectedDetails(regRows);
  setCurrentDetails(rows.map(({ courseTotal, ...rest }) => rest));

  setSummary((s) => ({
    ...s,
    monthKey,
    currentTotal,
    currentCount: rows.length,
    regCollectedTotal,
  }));
}


async function fetchUnpaidRevenueLive(monthInput = selectedLiveMonth) {
  const { monthKey } = getMonthBoundaries(monthInput);

  const { data, error } = await supabase
    .from("invoices")
    .select("id, full_name, status, month, paid_total, description1, amount1, description2, amount2")
    .eq("month", monthKey);

  if (error) {
    console.error("fetchUnpaidRevenueLive error:", error);
    return;
  }

  const isReg = (desc) => {
    const d = String(desc || "").toLowerCase();
    return (
      d.includes("frais d'inscription") ||
      d.includes("frais d’inscription") ||
      d.includes("inscription") ||
      d.includes("registration")
    );
  };

  const rows = (data || [])
    .map((inv) => {
      const a1 = Number(inv.amount1 || 0);
      const a2 = Number(inv.amount2 || 0);

      const d1Reg = isReg(inv.description1);
      const d2Reg = isReg(inv.description2);

      const regFee = (d1Reg ? a1 : 0) + (d2Reg ? a2 : 0);
      const courseTotal = (!d1Reg ? a1 : 0) + (!d2Reg ? a2 : 0);
      const paidTotal = Number(inv.paid_total || 0);

      const paidTowardCourse = Math.max(0, paidTotal - regFee);
      const remaining = courseTotal - paidTowardCourse;
      const regRemaining = Math.max(0, regFee - paidTotal);

      return {
        id: inv.id,
        name: inv.full_name || "—",
        status: inv.status,
        remaining,
        regRemaining,
        courseTotal,
        regFee,
      };
    })
    .filter((r) => r.courseTotal > 0)
    .filter((r) => (r.status === "pending" || r.status === "partial") && r.remaining > 0)
    .sort((a, b) =>
      (a.name || "").localeCompare(b.name || "", "fr", { sensitivity: "base" })
    );

  const unpaidTotal = rows.reduce((sum, r) => sum + Number(r.remaining || 0), 0);

  const regUnpaidTotal = rows.reduce(
    (sum, r) => sum + Number(r.regRemaining || 0),
    0
  );

  const regUnpaidRows = (data || [])
    .map((inv) => {
      const a1 = Number(inv.amount1 || 0);
      const a2 = Number(inv.amount2 || 0);

      const d1Reg = isReg(inv.description1);
      const d2Reg = isReg(inv.description2);

      const regFee = (d1Reg ? a1 : 0) + (d2Reg ? a2 : 0);
      const paidTotal = Number(inv.paid_total || 0);

      const regRemaining = Math.max(0, regFee - paidTotal);

      return {
        id: inv.id,
        name: inv.full_name || "—",
        amount: regRemaining,
        status: inv.status,
      };
    })
    .filter((r) => (r.status === "pending" || r.status === "partial") && r.amount > 0)
    .sort((a, b) =>
      (a.name || "").localeCompare(b.name || "", "fr", { sensitivity: "base" })
    );

  setRegUnpaidDetails(regUnpaidRows);
  setUnpaidDetails(rows.map(({ courseTotal, regFee, regRemaining, ...rest }) => rest));

  setSummary((s) => ({
    ...s,
    monthKey,
    unpaidCount: rows.length,
    unpaidTotal,
    regUnpaidTotal,
  }));
}

async function fetchRevertedPaymentsLive(monthInput = selectedLiveMonth) {
  const { monthKey } = getMonthBoundaries(monthInput);

  const { data, error } = await supabase
    .from("invoice_items")
    .select(
      "id, amount, invoice_id, created_at, reverted, invoices!inner(id, full_name, invoice_no, status, month)"
    )
    .eq("reverted", true)
    .eq("invoices.month", monthKey)
    .order("created_at", { ascending: false });

  if (error) {
    console.error("fetchRevertedPaymentsLive error:", error);
    return;
  }

  const byInvoice = new Map();

  for (const row of data || []) {
    const inv = row.invoices;
    const key = row.invoice_id;

    const prev = byInvoice.get(key) || {
      id: key,
      name: inv?.full_name || "—",
      invoiceNo: inv?.invoice_no || "—",
      amount: 0,
    };

    prev.amount += Number(row.amount || 0);
    byInvoice.set(key, prev);
  }

  const rows = Array.from(byInvoice.values()).sort((a, b) =>
    (a.name || "").localeCompare(b.name || "", "fr", { sensitivity: "base" })
  );

  const revertedTotal = rows.reduce((sum, r) => sum + Number(r.amount || 0), 0);

  setRevertedDetails(rows);

  setSummary((s) => ({
    ...s,
    monthKey,
    revertedTotal,
    revertedCount: rows.length,
  }));
}


    // ----------------- RENDER -----------------
    return (
      <div className="p-4 bg-white border rounded shadow">
        <h2 className="text-lg font-bold mb-4">Enregistrer un Paiement</h2>

        {/* ✅ LIVE Revenue Summary */}
<div className="mb-4 border rounded-lg bg-gray-50 p-3">
   <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-3">
    <div>
      <p className="text-xs text-gray-600">
        Live view — {summary.monthKey ? formatMonth(summary.monthKey) : "—"}
      </p>
    </div>

    <div className="w-full md:w-auto">
      <label className="block text-xs text-gray-600 mb-1">
        Select month
      </label>
      <input
  type="month"
  value={selectedLiveMonth}
  onChange={(e) => setSelectedLiveMonth(e.target.value)}
  max={getMaxSelectableLiveMonth()}
  className="border rounded px-2 py-1 bg-white w-full md:w-auto"
/>
    </div>
  </div>
  <div className="mt-3 grid grid-cols-1 md:grid-cols-4 gap-3">
  <div
  ref={expectedCardRef}
  className="relative bg-white border rounded-lg p-3 cursor-pointer"
  onMouseEnter={() => setExpectedHovered(true)}
  onMouseLeave={() => setExpectedHovered(false)}
>
  <p className="text-sm text-gray-600">Expected revenue (active enrollments)</p>
  <p className="text-xl font-bold">{formatCurrencyUSD(summary.expectedTotal)}</p>
  <p className="text-xs text-gray-500 mt-1">
    Active enrollments in selected month: <b>{summary.expectedCount}</b>
  </p>
</div>

<div
  ref={currentCardRef}
  className="relative bg-white border rounded-lg p-3 cursor-pointer"
  onMouseEnter={() => setCurrentHovered(true)}
  onMouseLeave={() => setCurrentHovered(false)}
>
  <p className="text-sm text-gray-600">Current revenue (approved payments for selected month)</p>
  <p className="text-xl font-bold">
  {formatCurrencyUSD(summary.currentTotal)}

  {/* Desktop inline */}
  <span className="hidden md:inline text-sm font-medium text-gray-500">
    {" "} / ({formatCurrencyUSD(summary.regCollectedTotal)}) Registration fees
  </span>
</p>

{/* Mobile separate line */}
<p className="md:hidden text-sm font-medium text-gray-500 mt-1">
  Registration fees ({formatCurrencyUSD(summary.regCollectedTotal)})
</p>


    <p className="text-xs text-gray-500 mt-1">
    Approved payments: <b>{summary.currentCount || 0}</b>
  </p>

</div>

<div
  ref={revertedCardRef}
  className="relative bg-white border rounded-lg p-3 cursor-pointer"
  onMouseEnter={() => setRevertedHovered(true)}
  onMouseLeave={() => setRevertedHovered(false)}
>
  <p className="text-sm text-gray-600">Reverted payments (selected month)</p>
  <p className="text-xl font-bold">{formatCurrencyUSD(summary.revertedTotal)}</p>

  <p className="text-xs text-gray-500 mt-1">
    Reverted payments: <b>{summary.revertedCount || 0}</b>
  </p>
</div>


<div
  ref={unpaidCardRef}
  className="relative bg-white border rounded-lg p-3 cursor-pointer"
  onMouseEnter={() => setUnpaidHovered(true)}
  onMouseLeave={() => setUnpaidHovered(false)}
>
  <p className="text-sm text-gray-600">Unpaid (selected month)</p>
  <p className="text-xl font-bold">
  {formatCurrencyUSD(summary.unpaidTotal)}

  {/* Desktop inline */}
  <span className="hidden md:inline text-sm font-medium text-gray-500">
    {" "} / ({formatCurrencyUSD(summary.regUnpaidTotal)}) Registration fees
  </span>
</p>

{/* Mobile separate line */}
<p className="md:hidden text-sm font-medium text-gray-500 mt-1">
  Registration fees ({formatCurrencyUSD(summary.regUnpaidTotal)})
</p>


  <p className="text-xs text-gray-500 mt-1">
    Unpaid invoices: <b>{summary.unpaidCount}</b>
  </p>
</div>
</div>
</div>
<HoverOverlay
  anchorRef={expectedCardRef}
  visible={expectedHovered}
  onMouseEnter={() => setExpectedHovered(true)}
  onMouseLeave={() => setExpectedHovered(false)}
  width={420}
>
  <div className="px-4 py-3 text-sm">
    <p className="font-semibold text-gray-800 mb-2 text-center">
      Active enrollments (selected month)
    </p>

    {expectedDetails.length === 0 ? (
      <p className="text-gray-500 italic text-center">—</p>
    ) : (
      <ul className="space-y-1 max-h-60 overflow-auto">
        {expectedDetails.map((r) => (
          <li
            key={r.id}
            className="flex justify-between gap-3 bg-blue-50 px-2 py-1 rounded-md"
          >
            <span className="truncate">
              {r.name} <span className="text-xs text-gray-500">({r.plan})</span>
            </span>
            <b className="whitespace-nowrap">{formatCurrencyUSD(r.price)}</b>
          </li>
        ))}
      </ul>
    )}
  </div>
</HoverOverlay>

<HoverOverlay
  anchorRef={currentCardRef}
  visible={currentHovered}
  onMouseEnter={() => setCurrentHovered(true)}
  onMouseLeave={() => setCurrentHovered(false)}
  width={420}
>
  <div className="px-4 py-3 text-sm">
    <p className="font-semibold text-gray-800 mb-2 text-center">
      Approved payments (selected month)
    </p>

    {currentDetails.length === 0 ? (
      <p className="text-gray-500 italic text-center">—</p>
    ) : (
      <ul className="space-y-1 max-h-60 overflow-auto">
        {currentDetails.map((r) => (
          <li
            key={r.id}
            className="flex justify-between gap-3 bg-green-50 px-2 py-1 rounded-md"
          >
            <span className="truncate">{r.name}</span>
            <b className="whitespace-nowrap">{formatCurrencyUSD(r.amount)}</b>
          </li>
        ))}
      </ul>
    )}
 
  {regCollectedDetails.length > 0 && (
  <>
    <div className="my-3 border-t pt-3" />
    <p className="font-semibold text-gray-800 mb-2 text-center">
      Registration fees collected (selected month)
    </p>

    <ul className="space-y-1 max-h-48 overflow-auto">
      {regCollectedDetails.map((r) => (
        <li
          key={r.id}
          className="flex justify-between gap-3 bg-emerald-50 px-2 py-1 rounded-md"
        >
          <span className="truncate">{r.name}</span>
          <b className="whitespace-nowrap">{formatCurrencyUSD(r.amount)}</b>
        </li>
      ))}
    </ul>
  </>
)}
 </div>
</HoverOverlay>

<HoverOverlay
  anchorRef={revertedCardRef}
  visible={revertedHovered}
  onMouseEnter={() => setRevertedHovered(true)}
  onMouseLeave={() => setRevertedHovered(false)}
  width={420}
>
  <div className="px-4 py-3 text-sm">
    <p className="font-semibold text-gray-800 mb-2 text-center">
      Reverted payments (selected month)
    </p>

    {revertedDetails.length === 0 ? (
      <p className="text-gray-500 italic text-center">—</p>
    ) : (
      <ul className="space-y-1 max-h-60 overflow-auto">
        {revertedDetails.map((r) => (
          <li
            key={r.id}
            className="flex justify-between gap-3 bg-orange-50 px-2 py-1 rounded-md"
          >
            <span className="truncate">
              {r.name} <span className="text-xs text-gray-500">({r.invoiceNo})</span>
            </span>
            <b className="whitespace-nowrap">{formatCurrencyUSD(r.amount)}</b>
          </li>
        ))}
      </ul>
    )}
  </div>
</HoverOverlay>


<HoverOverlay
  anchorRef={unpaidCardRef}
  visible={unpaidHovered}
  onMouseEnter={() => setUnpaidHovered(true)}
  onMouseLeave={() => setUnpaidHovered(false)}
  width={420}
>
  <div className="px-4 py-3 text-sm">
    <p className="font-semibold text-gray-800 mb-2 text-center">
      Unpaid invoices (selected month)
    </p>

    {unpaidDetails.length === 0 ? (
      <p className="text-gray-500 italic text-center">Aucune facture impayée 🎉</p>
    ) : (
      <ul className="space-y-1 max-h-60 overflow-auto">
        {unpaidDetails.map((r) => (
          <li
            key={r.id}
            className="flex justify-between gap-3 bg-red-50 px-2 py-1 rounded-md"
          >
            <span className="truncate">{r.name}</span>
            <b className="text-red-600 whitespace-nowrap">
              {formatCurrencyUSD(r.remaining)}
            </b>
          </li>
        ))}
      </ul>
    )}
  
  {regUnpaidDetails.length > 0 && (
  <>
    <div className="my-3 border-t pt-3" />
    <p className="font-semibold text-gray-800 mb-2 text-center">
      Registration fees unpaid (selected month)
    </p>

    <ul className="space-y-1 max-h-48 overflow-auto">
      {regUnpaidDetails.map((r) => (
        <li
          key={r.id}
          className="flex justify-between gap-3 bg-rose-50 px-2 py-1 rounded-md"
        >
          <span className="truncate">{r.name}</span>
          <b className="whitespace-nowrap">{formatCurrencyUSD(r.amount)}</b>
        </li>
      ))}
    </ul>
  </>
)}
</div>
</HoverOverlay>



        {/* Select invoice */}
        <label className="block mb-2 font-medium">Choisir une facture</label>
        <select
          value={selectedInvoiceId}
          onChange={(e) => {
  setSelectedInvoiceId(e.target.value);
  setProofUrl(null);
  localStorage.removeItem("admin_payment_proof_url");
  if (proofInputRef.current) proofInputRef.current.value = "";
}}
          className="w-full border px-2 py-1 rounded mb-4"
        >
          <option value="">-- Sélectionner une facture --</option>
          {invoices.map((inv) => (
            <option key={inv.id} value={inv.id}>
              {inv.full_name} | Total: USD {inv.total} | Payé: USD{" "}
              {inv.paid_total} | Restant: USD {inv.total - inv.paid_total} | {formatMonth(inv.month)}
              
            </option>
          ))}
        </select>

        {/* Amount */}
{method !== "card" ? (
  <>
    <label className="block mb-2 font-medium">
      Montant payé
    </label>

    <input
      type="number"
      min="0"
      step="0.01"
      value={amount}
      onChange={(e) => setAmount(e.target.value)}
      className="w-full border px-2 py-1 rounded mb-3"
    />

    <label className="flex items-center gap-2 mb-4 cursor-pointer">
      <input
        type="checkbox"
        checked={hasAdvancePayment}
        onChange={(e) => {
          const checked = e.target.checked;
          setHasAdvancePayment(checked);

          if (!checked) {
            resetAdvancePaymentForm();
          }
        }}
      />

      <span className="font-medium">
        Ce paiement comprend un paiement anticipé
      </span>
    </label>

    {hasAdvancePayment && (
      <div className="mb-4 border border-blue-200 bg-blue-50 rounded-lg p-4">
        <div className="flex items-center justify-between gap-3 mb-3">
          <div>
            <p className="font-semibold text-blue-900">
              Répartition du paiement
            </p>

            <p className="text-xs text-blue-700">
              Indiquez les montants destinés aux mois futurs.
            </p>
          </div>

          <button
            type="button"
            onClick={addAdvanceAllocation}
            className="bg-blue-600 text-white px-3 py-1.5 rounded text-sm hover:bg-blue-700"
          >
            + Ajouter un mois
          </button>
        </div>

        <div className="space-y-3">
          {advanceAllocations.map((row, index) => (
            <div
              key={index}
              className="grid grid-cols-1 md:grid-cols-[1fr_1fr_1fr_auto] gap-2 items-end bg-white border rounded-lg p-3"
            >
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">
                  Mois
                </label>

                <input
                  type="month"
                  value={row.targetMonth}
                  onChange={(e) =>
                    updateAdvanceAllocation(
                      index,
                      "targetMonth",
                      e.target.value
                    )
                  }
                  className="w-full border rounded px-2 py-1"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">
                  Catégorie
                </label>

                <select
                  value={row.category}
                  onChange={(e) =>
                    updateAdvanceAllocation(
                      index,
                      "category",
                      e.target.value
                    )
                  }
                  className="w-full border rounded px-2 py-1"
                >
                  <option value="natation">Natation</option>
                  <option value="aquafitness">Aquafitness</option>
                  <option value="annual_fee">Frais annuel</option>
                  <option value="other">Autre</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">
                  Montant
                </label>

                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={row.amount}
                  onChange={(e) =>
                    updateAdvanceAllocation(
                      index,
                      "amount",
                      e.target.value
                    )
                  }
                  className="w-full border rounded px-2 py-1"
                />
              </div>

              <button
                type="button"
                onClick={() => removeAdvanceAllocation(index)}
                className="bg-red-100 text-red-700 px-3 py-1 rounded hover:bg-red-200"
              >
                Retirer
              </button>
            </div>
          ))}
        </div>

        <div className="mt-4 border-t border-blue-200 pt-3 space-y-1 text-sm">
          <div className="flex justify-between">
            <span>Paiement reçu</span>
            <b>{formatCurrencyUSD(Number(amount || 0))}</b>
          </div>

          <div className="flex justify-between">
            <span>Montant anticipé</span>
            <b>{formatCurrencyUSD(advanceTotal)}</b>
          </div>

          <div className="flex justify-between">
            <span>Affecté à cette facture</span>
            <b>{formatCurrencyUSD(currentInvoiceAllocation)}</b>
          </div>

          {advanceTotal > Number(amount || 0) && (
            <p className="text-red-600 font-semibold mt-2">
              Le montant anticipé dépasse le paiement reçu.
            </p>
          )}
        </div>
      </div>
    )}
  </>
) : (
  <div className="mb-4 rounded-lg border border-blue-200 bg-blue-50 p-3">
    <p className="text-sm font-medium text-blue-900">
      Paiement sécurisé par carte
    </p>

    <p className="text-xs text-blue-700 mt-1">
      Le solde restant de la facture sera déterminé
      automatiquement par le serveur.
    </p>
  </div>
)}

        {/* Method */}
        <label className="block mb-2 font-medium">Méthode de paiement</label>
        <select
          value={method}
          onChange={(e) => {
  const value = e.target.value;
  setMethod(value);

  if (value !== "transfer") {
    setProofUrl(null);
    localStorage.removeItem("admin_payment_proof_url");
    if (proofInputRef.current) proofInputRef.current.value = "";
  }
}}
          className="w-full border px-2 py-1 rounded mb-4"
        >
          <option value="cash">Espèces</option>
          <option value="card">Carte</option>
          <option value="transfer">Virement</option>
          <option value="other">Autre</option>
        </select>

        {method === "transfer" && (
  <div className="mb-4">
    <label className="block mb-2 font-medium">
      Preuve de virement
    </label>

    <input
  ref={proofInputRef}
  type="file"
  accept=".pdf,.jpg,.jpeg,.png"
  onChange={(e) => handleProofPick(e?.target?.files?.[0])}
  className="w-full border px-2 py-1 rounded"
/>

    {uploadingProof && (
      <p className="text-sm text-gray-500 mt-2">Téléversement en cours...</p>
    )}

    {!uploadingProof && proofUrl && (
      <a
        href={proofUrl}
        target="_blank"
        rel="noreferrer"
        className="text-sm text-blue-600 underline mt-2 inline-block"
      >
        Voir la preuve téléversée
      </a>
    )}
  </div>
)}

        {/* Notes */}
        <label className="block mb-2 font-medium">Notes</label>
        <textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          className="w-full border px-2 py-1 rounded mb-4"
        ></textarea>

        {/* Submit */}
        <button
  onClick={handlePayment}
  disabled={loading}
  className="bg-aquaBlue text-white px-4 py-2 rounded hover:bg-orange-600"
>
  {loading
    ? "Enregistrement..."
    : method === "card"
    ? "Payer par carte"
    : "Enregistrer Paiement"}
</button>

        {/* 🔹 Pending Payments Section */}
<h2 className="text-lg font-bold mt-8 mb-4 text-yellow-700">
  Paiements en attente
</h2>

<div className="bg-yellow-50 border border-yellow-200 rounded p-3 mb-6">

  {/* EMPTY STATE */}
  {pendingPayments.length === 0 && (
    <p className="text-gray-600 text-sm text-center">
      Aucun paiement en attente.
    </p>
  )}

  {pendingPayments.length > 0 && (
    <>
      {/* ================= DESKTOP TABLE ================= */}
      <div className="hidden md:block">
        <table className="min-w-full text-sm">
          <thead className="bg-yellow-100">
            <tr>
              <th className="px-3 py-2 text-left">Client</th>
              <th className="px-3 py-2 text-left">Facture</th>
              <th className="px-3 py-2 text-left">Montant</th>
              <th className="px-3 py-2 text-left">Méthode</th>
              <th className="px-3 py-2 text-left">Date</th>
              <th className="px-3 py-2 text-left">Preuve</th>
              <th className="px-3 py-2 text-left">
                {role === "admin" ? "Actions" : "Statut"}
              </th>
            </tr>
          </thead>

          <tbody>
            {pendingPayments.map((p) => (
              <tr key={p.id} className="border-t">
                <td className="px-3 py-2">
                  {p.invoices?.full_name || "—"}
                </td>

                <td className="px-3 py-2">
                  {p.invoices?.invoice_no || "—"}
                </td>

                <td className="px-3 py-2">
                  USD {Number(p.amount).toFixed(2)}
                </td>

                <td className="px-3 py-2 capitalize">
                  {p.method}
                </td>

                <td className="px-3 py-2">
                  {formatDateFrSafe(p.paid_at)}
                </td>

                <td className="px-3 py-2">
                  {p.method === "transfer" && p.invoices?.proof_url ? (
                    <a
                      href={p.invoices.proof_url}
                      target="_blank"
                      rel="noreferrer"
                      className="text-blue-600 underline"
                    >
                      Voir preuve
                    </a>
                  ) : (
                    "—"
                  )}
                </td>

                {role === "admin" ? (
                  <td className="px-3 py-2 flex gap-2">
                    <button
                      onClick={() => approvePayment(p.id)}
                      className="bg-green-600 text-white px-2 py-1 rounded text-xs"
                    >
                      Approuver
                    </button>
                    <button
                      onClick={() => rejectPayment(p.id)}
                      className="bg-red-500 text-white px-2 py-1 rounded text-xs"
                    >
                      Rejeter
                    </button>
                  </td>
                ) : (
                  <td className="px-3 py-2 text-yellow-700 font-medium">
                    En attente d’approbation
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* ================= MOBILE CARDS ================= */}
      <div className="md:hidden space-y-3">
        {pendingPayments.map((p) => (
          <div
            key={p.id}
            className="bg-white border rounded-lg p-3 shadow-sm"
          >
            <div className="flex justify-between items-start">
              <div>
                <p className="font-semibold text-gray-800">
                  {p.invoices?.full_name || "—"}
                </p>
                <p className="text-xs text-gray-500">
                  Facture: {p.invoices?.invoice_no || "—"}
                </p>
              </div>

              <span className="text-sm font-bold text-yellow-700">
                USD {Number(p.amount).toFixed(2)}
              </span>
            </div>

            <div className="mt-2 text-sm space-y-1">
              <p><b>Méthode:</b> {p.method}</p>
              <p><b>Date:</b> {formatDateFrSafe(p.paid_at)}</p>

              {p.method === "transfer" && p.invoices?.proof_url && (
                <a
                  href={p.invoices.proof_url}
                  target="_blank"
                  rel="noreferrer"
                  className="text-blue-600 underline text-sm"
                >
                  Voir preuve
                </a>
              )}
            </div>

            {/* Actions */}
            <div className="mt-3">
              {role === "admin" ? (
                <div className="flex gap-2">
                  <button
                    onClick={() => approvePayment(p.id)}
                    className="flex-1 bg-green-600 text-white px-3 py-2 rounded text-sm"
                  >
                    Approuver
                  </button>
                  <button
                    onClick={() => rejectPayment(p.id)}
                    className="flex-1 bg-red-500 text-white px-3 py-2 rounded text-sm"
                  >
                    Rejeter
                  </button>
                </div>
              ) : (
                <p className="text-yellow-700 text-sm font-medium">
                  Paiement en attente d’approbation
                </p>
              )}
            </div>
          </div>
        ))}
      </div>
    </>
  )}
</div>


        {/* Payment History */}
        <h2 className="text-lg font-bold mb-4">Historique des Paiements</h2>

        {/* Filter section */}
        <div className="mb-4">
          <label className="block mb-2 font-medium">Filtrer par client</label>
          <input
            type="text"
            placeholder="Rechercher un client..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full border px-2 py-1 rounded mb-2"
          />
          <select
            value={selectedProfileId}
            onChange={(e) => {
              setSelectedProfileId(e.target.value);
              setPage(1);
            }}
            className="w-full border px-2 py-1 rounded"
          >
            <option value="">-- Tous les clients --</option>
            {filteredProfiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.full_name}
              </option>
            ))}
          </select>
        </div>

        {/* Payments Table */}
        <div className="bg-gray-50 border rounded p-2">

  {/* DESKTOP TABLE */}
  <div className="hidden md:block">
          <table className="min-w-full text-sm">
            <thead className="bg-gray-200">
              <tr>
                <th className="px-3 py-2 text-left">Nom</th>
                <th className="px-3 py-2 text-left">Facture</th>
                <th className="px-3 py-2 text-left">Montant</th>
                <th className="px-3 py-2 text-left">Méthode</th>
                <th className="px-3 py-2 text-left">Date</th>
                <th className="px-3 py-2 text-left">Preuve</th>
                <th className="px-3 py-2 text-left">Notes</th>
                {role === "admin" && (
                  <th className="px-3 py-2 text-left">Actions</th>
                )}
              </tr>
            </thead>
            <tbody>
              {payments.map((p) => (
                <tr key={p.id} className="border-t">
                  <td className="px-3 py-2">{p.invoices?.full_name || "—"}</td>
                  <td className="px-3 py-2">{p.invoices?.invoice_no}</td>
                  <td className="px-3 py-2">
                    USD {Number(p.amount).toFixed(2)}
                  </td>
                  <td className="px-3 py-2">{p.method}</td>
                  <td className="px-3 py-2">{formatDateFrSafe(p.paid_at)}</td>
                  <td className="px-3 py-2">
                    {p.invoices?.proof_url ? (
                      <a
                        href={p.invoices.proof_url}
                        target="_blank"
                        rel="noreferrer"
                        className="text-blue-600 underline"
                      >
                        Voir preuve
                      </a>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="px-3 py-2">{p.notes || "—"}</td>
                {/* 🔁 Action column */}
                    {role === "admin" && (
                      <td className="px-3 py-2">
                        {p.stripe_payment_intent ? (
  <button
    onClick={() =>
      showAlert(
        "Ce paiement a été effectué par Stripe. Une annulation doit être traitée comme un remboursement Stripe."
      )
    }
    className="bg-orange-100 text-orange-700 border border-orange-300 px-2 py-1 text-xs rounded hover:bg-orange-200"
  >
    Rembourser
  </button>
) : (
  <button
    onClick={() =>
      handleRevertPayment(p.id, p.invoice_id, p.amount)
    }
    className="bg-red-100 text-red-700 border border-red-300 px-2 py-1 text-xs rounded hover:bg-red-200"
  >
    Annuler
  </button>
)}
                      </td>
                    )}
                  </tr>
                ))}
              {payments.length === 0 && (
                <tr>
                  <td colSpan="6" className="text-center py-4 text-gray-500">
                    Aucun paiement trouvé.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
         {/* MOBILE CARDS */}
  <div className="md:hidden space-y-3">
    {payments.map((p) => (
      <div key={p.id} className="bg-white border rounded-lg p-3 shadow-sm">
        <div className="flex justify-between">
          <div>
            <p className="font-semibold">{p.invoices?.full_name}</p>
            <p className="text-xs text-gray-500">
              Facture: {p.invoices?.invoice_no}
            </p>
          </div>
          <span className="font-bold text-blue-700">
            USD {Number(p.amount).toFixed(2)}
          </span>
        </div>

        <div className="mt-2 text-sm space-y-1">
          <p><b>Méthode:</b> {p.method}</p>
          <p><b>Date:</b> {formatDateFrSafe(p.paid_at)}</p>
          <p>
            <b>Preuve:</b>{" "}
            {p.invoices?.proof_url ? (
              <a
                href={p.invoices.proof_url}
                target="_blank"
                rel="noreferrer"
                className="text-blue-600 underline"
              >
                Voir preuve
              </a>
            ) : (
              "—"
            )}
          </p>
          {p.notes && <p><b>Notes:</b> {p.notes}</p>}
        </div>

        {role === "admin" && (
  p.stripe_payment_intent ? (
    <button
      onClick={() =>
        showAlert(
          "Ce paiement a été effectué par Stripe. Une annulation doit être traitée comme un remboursement Stripe."
        )
      }
      className="mt-3 w-full bg-orange-100 text-orange-700 border border-orange-300 px-3 py-2 rounded text-sm"
    >
      Rembourser
    </button>
  ) : (
    <button
      onClick={() =>  
        handleRevertPayment(
          p.id,
          p.invoice_id,
          p.amount
        )
      }
      className="mt-3 w-full bg-red-100 text-red-700 border px-3 py-2 rounded text-sm"
    >
      Annuler
    </button>
  )
)}
      </div>
    ))}
  </div>

</div>

        {/* Pagination */}
        <div className="flex items-center justify-between p-3">
          <span className="text-xs text-gray-600">
            Page {page} / {totalPages}
          </span>
          <div className="flex gap-2">
            <button
              className="px-2 py-1 border rounded disabled:opacity-50"
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={page <= 1}
            >
              Précédent
            </button>
            <button
              className="px-2 py-1 border rounded disabled:opacity-50"
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              disabled={page >= totalPages}
            >
              Suivant
            </button>
          </div>
        </div>
        {stripePaymentOpen && stripeInvoice && (
  <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 p-2 sm:p-4">
    <div className="w-full max-w-lg max-h-[95dvh] flex flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
      <div className="shrink-0 flex items-center justify-between border-b px-4 py-3 sm:px-5 sm:py-4">
        <div>
          <h3 className="text-lg font-bold text-gray-900">
            Paiement par carte
          </h3>

          <p className="text-sm text-gray-500">
            {stripeInvoice.full_name}
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setStripePaymentOpen(false);
            setStripeInvoice(null);
            setStripeUser(null);
          }}
          className="text-2xl leading-none text-gray-500 hover:text-gray-800"
        >
          ×
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3 sm:p-5">
        <div className="mb-4 rounded-lg bg-gray-50 p-3">
          <div className="flex justify-between text-sm">
            <span className="text-gray-600">
              Total facture
            </span>

            <strong>
              {formatCurrencyUSD(
                Number(stripeInvoice.total || 0)
              )}
            </strong>
          </div>

          <div className="mt-1 flex justify-between text-sm">
            <span className="text-gray-600">
              Déjà payé
            </span>

            <strong>
              {formatCurrencyUSD(
                Number(stripeInvoice.paid_total || 0)
              )}
            </strong>
          </div>

          <div className="mt-2 flex justify-between border-t pt-2">
            <span className="font-semibold">
              À payer
            </span>

            <strong className="text-lg">
              {formatCurrencyUSD(
                Number(stripeInvoice.remaining || 0)
              )}
            </strong>
          </div>
        </div>

        <PaymentPage
          invoiceId={stripeInvoice.id}
          user={stripeUser}
          invoiceType="school"
        />
      </div>
    </div>
  </div>
)}
      </div>
    );
  }
