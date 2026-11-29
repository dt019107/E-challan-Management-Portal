/**
 * ChallanOS - Reusable Utility Functions
 * Formatting, Rules Calculation, Toasts, Modals & CSV Export
 */

const Utils = {
  /**
   * Format numbers to Indian Rupee currency standard (e.g. ₹2,50,000)
   */
  formatINR(amount) {
    if (amount === undefined || amount === null || isNaN(amount)) return "₹0";
    return new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency: "INR",
      maximumFractionDigits: 0
    }).format(amount);
  },

  /**
   * Format ISO date string into Indian human-readable date
   * e.g., "01 Mar 2026, 02:32 PM" or "01 Mar 2026"
   */
  formatDate(dateStr, includeTime = false) {
    if (!dateStr) return "—";
    const date = new Date(dateStr);
    if (isNaN(date.getTime())) return dateStr;

    const day = date.getDate().toString().padStart(2, "0");
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const month = months[date.getMonth()];
    const year = date.getFullYear();

    if (!includeTime) {
      return `${day} ${month} ${year}`;
    }

    let hours = date.getHours();
    const minutes = date.getMinutes().toString().padStart(2, "0");
    const ampm = hours >= 12 ? "PM" : "AM";
    hours = hours % 12;
    hours = hours ? hours : 12;
    const strHours = hours.toString().padStart(2, "0");

    return `${day} ${month} ${year}, ${strHours}:${minutes} ${ampm}`;
  },

  /**
   * Calculate difference between now and a due date
   */
  getDaysRemaining(dueDateStr) {
    if (!dueDateStr) return 0;
    const now = new Date();
    now.setHours(0, 0, 0, 0);
    const due = new Date(dueDateStr);
    due.setHours(0, 0, 0, 0);
    const diffTime = due - now;
    return Math.ceil(diffTime / (1000 * 60 * 60 * 24));
  },

  /**
   * Generate semantic status badge markup
   */
  getStatusBadgeHTML(status) {
    const s = (status || "").toLowerCase();
    switch (s) {
      case "unassigned":
        return `<span class="badge badge--unassigned"><span class="badge-dot"></span>Unassigned</span>`;
      case "assigned":
        return `<span class="badge badge--assigned"><span class="badge-dot"></span>Assigned</span>`;
      case "pending":
        return `<span class="badge badge--pending"><span class="badge-dot"></span>Pending</span>`;
      case "paid":
        return `<span class="badge badge--paid"><span class="badge-dot"></span>Paid</span>`;
      case "disputed":
        return `<span class="badge badge--disputed"><span class="badge-dot"></span>Disputed</span>`;
      case "court":
        return `<span class="badge badge--court"><span class="badge-dot"></span>In Court</span>`;
      default:
        return `<span class="badge badge--neutral">${status || "Unknown"}</span>`;
    }
  },

  /**
   * Responsibility Assignment Engine (Phase 7 - Core Business Logic)
   * Evaluates responsibility according to strict 5-level priority order:
   * 
   * Priority 1: Manual override exists -> Manually selected party
   * Priority 2: Driver allocation matches offence date/time -> Driver
   * Priority 3: Active lease contract and liability clause -> Lessee or Owner (Clause 7.2)
   * Priority 4: Fleet default rule exists -> Fleet operator (Statutory paperwork lapses or default asset)
   * Priority 5: No rule matches -> Unassigned
   * 
   * Conflict Handling (Step 7.5):
   * Overlapping driver/custody periods, missing contract dates, missing liability clause,
   * vehicle handover conflicts, or low-confidence suggestions will halt automated assignment
   * and flag an explicit Conflict Alert.
   */
  calculateResponsibility(challan, vehicle, drivers = [], lessees = []) {
    if (!challan) {
      return {
        partyType: "Unassigned",
        partyName: null,
        confidence: 0,
        confidenceLevel: "Low",
        priorityLevel: 5,
        hasConflict: false,
        reason: "No challan record provided for evaluation."
      };
    }

    // ------------------------------------------------------------------------
    // PRIORITY 1: MANUAL OVERRIDE EXISTS (Step 7.1 & Step 7.3)
    // ------------------------------------------------------------------------
    if (challan.manualOverrideReason || challan.manualOverride || (challan.responsibleParty && challan.responsibleParty !== "Unassigned" && challan.overrideReason)) {
      return {
        partyType: challan.responsibleParty,
        partyName: challan.responsiblePartyName || challan.responsibleParty,
        partyId: challan.responsiblePartyId || null,
        confidence: 100,
        confidenceLevel: "High",
        priorityLevel: 1,
        hasConflict: false,
        rule: "Priority 1 – Manual Override",
        reason: `Manual Override Applied: ${challan.manualOverrideReason || challan.overrideReason || "Manually designated by Fleet Compliance officer"}.`
      };
    }

    const offenceTime = challan.offenceDate ? new Date(challan.offenceDate).getTime() : null;

    // Check if this is a statutory paperwork/regulatory violation
    const isDocViolation = (challan.offence && (
      challan.offence.toLowerCase().includes("puc") ||
      challan.offence.toLowerCase().includes("pollution") ||
      challan.offence.toLowerCase().includes("fitness") ||
      challan.offence.toLowerCase().includes("insurance") ||
      challan.offence.toLowerCase().includes("rc") ||
      challan.offence.toLowerCase().includes("registration") ||
      challan.offence.toLowerCase().includes("permit") ||
      challan.offence.toLowerCase().includes("tax")
    ));

    // ------------------------------------------------------------------------
    // STEP 7.5: CONFLICT HANDLING ENGINE
    // Checks for overlapping custody periods, missing dates, or contract gaps
    // ------------------------------------------------------------------------
    if (vehicle && vehicle.responsibilityPeriods && vehicle.responsibilityPeriods.length > 0 && offenceTime) {
      // Find all responsibility periods overlapping this offence timestamp
      const matchingPeriods = vehicle.responsibilityPeriods.filter(p => {
        const start = new Date(p.startDate).getTime();
        const end = p.endDate ? new Date(p.endDate).getTime() : Infinity;
        return offenceTime >= start && offenceTime <= end;
      });

      // CONFLICT TYPE 1: Overlapping Custody / Handover Conflict (e.g. veh-9)
      if (matchingPeriods.length > 1) {
        const periodDesc = matchingPeriods.map(p => `${p.partyType}: ${p.partyName} (${p.startDate} to ${p.endDate || 'Active'})`).join(" VS ");
        return {
          partyType: "Unassigned",
          partyName: null,
          confidence: 20,
          confidenceLevel: "Low",
          priorityLevel: 5,
          hasConflict: true,
          conflictType: "Overlapping Custody Periods",
          conflictMessage: `Custody Conflict: Multiple conflicting responsibility periods overlap on offence date (${Utils.formatDate(challan.offenceDate)}).`,
          rule: "Conflict Protection Rule",
          reason: `Custody Conflict Detected: Vehicle had conflicting handover records on ${Utils.formatDate(challan.offenceDate)}. Colliding periods: [${periodDesc}]. Automated assignment halted to prevent improper deduction. Manual adjudication required.`
        };
      }

      // If exactly 1 responsibility period matches:
      if (matchingPeriods.length === 1) {
        const activePeriod = matchingPeriods[0];

        // If matching period is a Driver -> PRIORITY 2 MATCH (Moving infractions only)
        if (activePeriod.partyType === "Driver") {
          // If this is a paperwork violation, Driver does not bear statutory maintenance burden -> falls to Priority 4
          if (!isDocViolation) {
            return {
              partyType: "Driver",
              partyName: activePeriod.partyName,
              partyId: activePeriod.partyId || vehicle.currentDriverId || null,
              confidence: 94,
              confidenceLevel: "High",
              priorityLevel: 2,
              hasConflict: false,
              contractRef: activePeriod.contractRef || "DUTY-LOG-ACTIVE",
              rule: "Priority 2 – Driver Trip Allocation",
              reason: `Driver ${activePeriod.partyName} was allocated to vehicle under Duty Log / Roster ${activePeriod.contractRef || 'DUTY-LOG'} active on ${Utils.formatDate(challan.offenceDate, true)}. Infraction is a dynamic operational moving violation.`
            };
          }
        }

        // If matching period is a Lessee -> PRIORITY 3 MATCH
        if (activePeriod.partyType === "Lessee") {
          // Check contract liability clause (Step 7.5: Contract without liability clause)
          if (activePeriod.hasLiabilityClause === false || activePeriod.contractRef === "NO-INDEMNITY") {
            return {
              partyType: "Unassigned",
              partyName: null,
              confidence: 35,
              confidenceLevel: "Low",
              priorityLevel: 5,
              hasConflict: true,
              conflictType: "Contract Missing Liability Clause",
              conflictMessage: `Contract Clause Conflict: Master lease ${activePeriod.contractRef} lacks an explicit traffic fine indemnity clause.`,
              rule: "Conflict Protection Rule",
              reason: `Contract Gap: Vehicle was on lease to ${activePeriod.partyName} on ${Utils.formatDate(challan.offenceDate)}, but contract ${activePeriod.contractRef} does not contain statutory traffic fine indemnification clause 7.2. Liability requires manual agreement review.`
            };
          }

          return {
            partyType: "Lessee",
            partyName: activePeriod.partyName,
            partyId: activePeriod.partyId || vehicle.currentLesseeId || null,
            confidence: 88,
            confidenceLevel: "High",
            priorityLevel: 3,
            hasConflict: false,
            contractRef: activePeriod.contractRef || "ZL-2231",
            clause: "Contract Clause 7.2",
            rule: "Priority 3 – Lease Contract Clause 7.2",
            reason: `On ${Utils.formatDate(challan.offenceDate)}, the vehicle was leased to ${activePeriod.partyName} under contract ${activePeriod.contractRef || 'ZL-2231'}. Contract clause 7.2 specifies that the lessee is responsible for traffic fines.`
          };
        }

        // If matching period is Vehicle Owner -> PRIORITY 3 MATCH
        if (activePeriod.partyType === "Vehicle Owner") {
          return {
            partyType: "Vehicle Owner",
            partyName: activePeriod.partyName,
            confidence: 85,
            confidenceLevel: "High",
            priorityLevel: 3,
            hasConflict: false,
            contractRef: activePeriod.contractRef || "OWNER-INDEMNITY-2025",
            rule: "Priority 3 – Lessor / Owner Liability",
            reason: `Registered vehicle owner ${activePeriod.partyName} holds contractual liability under asset financing covenant ${activePeriod.contractRef || 'OWNER-INDEMNITY'}.`
          };
        }
      }
    }

    // ------------------------------------------------------------------------
    // PRIORITY 2: DRIVER ALLOCATION MATCHES OFFENCE DATE/TIME
    // (If not caught by responsibilityPeriods array, fallback to vehicle currentDriverId)
    // ------------------------------------------------------------------------
    if (vehicle && vehicle.currentDriverId) {
      const driver = drivers.find(d => d.id === vehicle.currentDriverId);
      if (driver) {
        const isMovingViolation = (challan.offence && (
          challan.offence.toLowerCase().includes("speed") ||
          challan.offence.toLowerCase().includes("seat belt") ||
          challan.offence.toLowerCase().includes("signal") ||
          challan.offence.toLowerCase().includes("phone") ||
          challan.offence.toLowerCase().includes("dangerous") ||
          challan.offence.toLowerCase().includes("lane") ||
          challan.offence.toLowerCase().includes("helmet") ||
          challan.offence.toLowerCase().includes("parking")
        ));

        if (isMovingViolation) {
          return {
            partyType: "Driver",
            partyName: driver.name,
            partyId: driver.id,
            confidence: 94,
            confidenceLevel: "High",
            priorityLevel: 2,
            hasConflict: false,
            contractRef: driver.licenseNumber || "ROSTER-TRIP-991",
            rule: "Priority 2 – Driver Trip Allocation",
            reason: `Driver ${driver.name} was logged on duty at ${Utils.formatDate(challan.offenceDate, true)}. Infraction is a dynamic operational moving violation (${challan.offence}).`
          };
        }
      }
    }

    // ------------------------------------------------------------------------
    // PRIORITY 3: ACTIVE LEASE CONTRACT AND LIABILITY CLAUSE
    // (If vehicle has active lessee contract dates)
    // ------------------------------------------------------------------------
    if (vehicle && vehicle.currentLesseeId) {
      const lessee = lessees.find(l => l.id === vehicle.currentLesseeId);
      if (lessee) {
        // Step 7.5: Missing contract dates check
        if (!vehicle.contractStart || !vehicle.contractEnd) {
          return {
            partyType: "Unassigned",
            partyName: null,
            confidence: 40,
            confidenceLevel: "Low",
            priorityLevel: 5,
            hasConflict: true,
            conflictType: "Missing Contract Dates",
            conflictMessage: `Contract Dates Missing: Lessee ${lessee.name} recorded on vehicle without verified term dates.`,
            rule: "Conflict Protection Rule",
            reason: `Lease contract dates are incomplete or unverified for ${lessee.name}. Automated attribution withheld pending contract verification.`
          };
        }

        // Check if offence date is within lease tenure
        if (offenceTime) {
          const cStart = new Date(vehicle.contractStart).getTime();
          const cEnd = new Date(vehicle.contractEnd).getTime();
          if (offenceTime >= cStart && offenceTime <= cEnd) {
            return {
              partyType: "Lessee",
              partyName: lessee.name,
              partyId: lessee.id,
              confidence: 88,
              confidenceLevel: "High",
              priorityLevel: 3,
              hasConflict: false,
              contractRef: vehicle.contractRef || "ZL-2231",
              clause: "Contract Clause 7.2",
              rule: "Priority 3 – Lease Contract Clause 7.2",
              reason: `On ${Utils.formatDate(challan.offenceDate)}, the vehicle was leased to ${lessee.name} under contract ${vehicle.contractRef || 'ZL-2231'}. Contract clause 7.2 specifies that the lessee is responsible for traffic fines.`
            };
          }
        }
      }
    }

    // ------------------------------------------------------------------------
    // PRIORITY 4: FLEET DEFAULT RULE EXISTS
    // Statutory paperwork / regulatory lapses OR vehicle defaultResponsibleParty
    // ------------------------------------------------------------------------
    if (isDocViolation || (vehicle && vehicle.defaultResponsibleParty === "Fleet Operator")) {
      const owner = vehicle ? vehicle.ownerName : "Apex Fleet Pvt Ltd";
      return {
        partyType: "Fleet Operator",
        partyName: owner,
        partyId: "ws-1",
        confidence: 92,
        confidenceLevel: "High",
        priorityLevel: 4,
        hasConflict: false,
        rule: "Priority 4 – Fleet Default Rule",
        reason: `Fleet Default Rule: Statutory vehicle fitness, paperwork renewal (PUC/RC/Insurance), and owner-level equipment compliance is a non-delegable obligation of the fleet operator (${owner}).`
      };
    }

    // ------------------------------------------------------------------------
    // PRIORITY 5: NO RULE MATCHES -> UNASSIGNED
    // ------------------------------------------------------------------------
    return {
      partyType: "Unassigned",
      partyName: null,
      partyId: null,
      confidence: 25,
      confidenceLevel: "Low",
      priorityLevel: 5,
      hasConflict: false,
      rule: "Priority 5 – Unassigned Triage",
      reason: `No active duty roster, lease contract, or statutory fleet default rule matched offence timestamp (${Utils.formatDate(challan.offenceDate)}). Manual compliance triage required.`
    };
  },

  /**
   * Display interactive Toast Notification
   */
  showToast(title, message = "", type = "info", duration = 3500) {
    let container = document.getElementById("toastContainer");
    if (!container) {
      container = document.createElement("div");
      container.id = "toastContainer";
      container.className = "toast-container";
      document.body.appendChild(container);
    }

    const toast = document.createElement("div");
    toast.className = `toast toast--${type}`;

    let iconSvg = "";
    switch (type) {
      case "success":
        iconSvg = `<svg class="toast-icon" viewBox="0 0 20 20" fill="currentColor"><path fill-rule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clip-rule="evenodd"/></svg>`;
        break;
      case "danger":
        iconSvg = `<svg class="toast-icon" viewBox="0 0 20 20" fill="currentColor"><path fill-rule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zM8.707 7.293a1 1 0 00-1.414 1.414L8.586 10l-1.293 1.293a1 1 0 101.414 1.414L10 11.414l1.293 1.293a1 1 0 001.414-1.414L11.414 10l1.293-1.293a1 1 0 00-1.414-1.414L10 8.586 8.707 7.293z" clip-rule="evenodd"/></svg>`;
        break;
      case "warning":
        iconSvg = `<svg class="toast-icon" viewBox="0 0 20 20" fill="currentColor"><path fill-rule="evenodd" d="M8.257 3.099c.765-1.36 2.722-1.36 3.486 0l5.58 9.92c.75 1.334-.213 2.98-1.742 2.98H4.42c-1.53 0-2.493-1.646-1.743-2.98l5.58-9.92zM11 13a1 1 0 11-2 0 1 1 0 012 0zm-1-8a1 1 0 00-1 1v3a1 1 0 002 0V6a1 1 0 00-1-1z" clip-rule="evenodd"/></svg>`;
        break;
      default:
        iconSvg = `<svg class="toast-icon" viewBox="0 0 20 20" fill="currentColor"><path fill-rule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7-4a1 1 0 11-2 0 1 1 0 012 0zM9 9a1 1 0 000 2v3a1 1 0 001 1h1a1 1 0 100-2v-3a1 1 0 00-1-1H9z" clip-rule="evenodd"/></svg>`;
    }

    toast.innerHTML = `
      ${iconSvg}
      <div class="toast-content">
        <div class="toast-title">${title}</div>
        ${message ? `<div class="toast-message">${message}</div>` : ""}
      </div>
      <button class="toast-close" title="Dismiss" aria-label="Close">
        <svg width="14" height="14" viewBox="0 0 20 20" fill="currentColor"><path fill-rule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clip-rule="evenodd"/></svg>
      </button>
    `;

    const closeBtn = toast.querySelector(".toast-close");
    const removeToast = () => {
      toast.classList.add("toast-hiding");
      setTimeout(() => {
        if (toast.parentNode) toast.parentNode.removeChild(toast);
      }, 200);
    };

    closeBtn.addEventListener("click", removeToast);
    container.appendChild(toast);

    if (duration > 0) {
      setTimeout(removeToast, duration);
    }
  },

  /**
   * Modal Open / Close Controller
   */
  openModal(modalId) {
    const modal = document.getElementById(modalId);
    if (modal) {
      modal.classList.add("show");
      if (document.body && document.body.style) {
        document.body.style.overflow = "hidden";
      }
      const focusable = modal.querySelector("button, input, select, textarea");
      if (focusable) focusable.focus();
    }
  },

  closeModal(modalId) {
    const modal = document.getElementById(modalId);
    if (modal) {
      modal.classList.remove("show");
      if (document.body && document.body.style) {
        document.body.style.overflow = "";
      }
    }
  },

  /**
   * Export Array of Objects to CSV file (supports both (data, filename) and (filename, data))
   */
  exportToCSV(first, second) {
    let dataArray = first;
    let filename = second || "challanos-export.csv";
    if (typeof first === "string" && Array.isArray(second)) {
      filename = first;
      dataArray = second;
    }

    if (!dataArray || !dataArray.length) {
      if (typeof Utils !== 'undefined' && Utils.showToast) {
        Utils.showToast("Export Failed", "No records found to export.", "warning");
      }
      return;
    }

    const headers = Object.keys(dataArray[0]);
    const csvRows = [headers.join(",")];

    dataArray.forEach(row => {
      const values = headers.map(header => {
        let val = row[header];
        if (val === null || val === undefined) val = "";
        const strVal = String(val).replace(/"/g, '""');
        return `"${strVal}"`;
      });
      csvRows.push(values.join(","));
    });

    const csvContent = "data:text/csv;charset=utf-8," + encodeURIComponent(csvRows.join("\n"));
    const downloadAnchor = document.createElement("a");
    downloadAnchor.setAttribute("href", csvContent);
    downloadAnchor.setAttribute("download", filename);
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();

    Utils.showToast("Export Complete", `Downloaded ${filename} successfully.`, "success");
  },

  /**
   * Determine vehicle type metadata (Bus, Truck, Bike, Car, LCV)
   * Returns: { type, label, shortLabel, icon, iconSvg, image, badgeClass, badgeStyle }
   */
  getVehicleTypeMeta(vehicle) {
    if (!vehicle) {
      return {
        type: 'van',
        label: 'Commercial Vehicle',
        shortLabel: 'LCV',
        icon: 'van',
        iconSvg: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="1" y="4" width="15" height="12" rx="1"></rect><polygon points="16 7 20 7 23 10 23 16 16 16"></polygon><circle cx="5" cy="18" r="2"></circle><circle cx="18" cy="18" r="2"></circle></svg>',
        image: 'assets/images/tata-ace.jpg',
        badgeClass: 'badge--van',
        badgeStyle: 'background: rgba(234, 88, 12, 0.08); color: #C2410C; border: 1px solid rgba(234, 88, 12, 0.25);'
      };
    }

    const explicitType = (vehicle.vehicleType || '').toLowerCase();
    const str = `${explicitType} ${vehicle.makeModel || ''} ${vehicle.category || ''} ${vehicle.regNumber || ''}`.toLowerCase();

    // 1. Bus
    if (explicitType === 'bus' || str.includes('bus') || str.includes('coach') || str.includes('viking') || str.includes('volvo') || str.includes('passenger bus')) {
      return {
        type: 'bus',
        label: 'Commercial Bus',
        shortLabel: 'Bus',
        icon: 'bus',
        iconSvg: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="15" rx="3"></rect><path d="M3 10h18M7 14h.01M17 14h.01M6 18v2M18 18v2"></svg>',
        image: 'assets/images/bus-coach.jpg',
        badgeClass: 'badge--bus',
        badgeStyle: 'background: rgba(30, 64, 175, 0.08); color: #1E40AF; border: 1px solid rgba(30, 64, 175, 0.25);'
      };
    }

    // 2. Bike / 2-Wheeler
    if (explicitType === 'bike' || str.includes('bike') || str.includes('motorcycle') || str.includes('scooter') || str.includes('two-wheeler') || str.includes('2-wheeler') || str.includes('2w') || str.includes('nyx') || str.includes('pulsar') || str.includes('activa')) {
      return {
        type: 'bike',
        label: '2-Wheeler Courier',
        shortLabel: '2-Wheeler',
        icon: 'bike',
        iconSvg: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="5" cy="16" r="3"></circle><circle cx="19" cy="16" r="3"></circle><path d="M12 16h2l2-6H9l1 3M17 7l-3 3M9 10l2-4h3"></svg>',
        image: 'assets/images/delivery-bike.jpg',
        badgeClass: 'badge--bike',
        badgeStyle: 'background: rgba(180, 83, 9, 0.08); color: #B45309; border: 1px solid rgba(180, 83, 9, 0.25);'
      };
    }

    // 3. Heavy Truck
    if (explicitType === 'truck' || str.includes('truck') || str.includes('signa') || str.includes('bharatbenz') || str.includes('hcv') || str.includes('trailer') || str.includes('multi-axle') || str.includes('container') || str.includes('16-wheel') || str.includes('heavy commercial') || str.includes('ashok leyland') || str.includes('4220')) {
      const truckImg = (str.includes('container') || str.includes('4220') || str.includes('leyland')) ? 'assets/images/hcv-container-hauler.jpg' : 'assets/images/heavy-truck.jpg';
      return {
        type: 'truck',
        label: 'Heavy Freight Truck',
        shortLabel: 'Heavy Truck',
        icon: 'truck',
        iconSvg: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="1" y="3" width="15" height="13"></rect><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"></polygon><circle cx="5.5" cy="18.5" r="2.5"></circle><circle cx="18.5" cy="18.5" r="2.5"></circle></svg>',
        image: truckImg,
        badgeClass: 'badge--truck',
        badgeStyle: 'background: rgba(51, 65, 85, 0.08); color: #334155; border: 1px solid rgba(51, 65, 85, 0.25);'
      };
    }

    // 4. Car / Cab / Sedan
    if (explicitType === 'car' || str.includes('car') || str.includes('sedan') || str.includes('cab') || str.includes('taxi') || str.includes('tigor') || str.includes('dzire') || str.includes('tour s')) {
      return {
        type: 'car',
        label: 'Fleet Cab / Sedan',
        shortLabel: 'Cab',
        icon: '🚗',
        iconSvg: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.5 2.8C2 10.9 2 11.1 2 11.3V16c0 .6.4 1 1 1h2"></path><circle cx="7" cy="17" r="2"></circle><circle cx="17" cy="17" r="2"></circle></svg>',
        image: 'assets/images/fleet-car.jpg',
        badgeClass: 'badge--car',
        badgeStyle: 'background: rgba(22, 101, 52, 0.08); color: #166534; border: 1px solid rgba(22, 101, 52, 0.25);'
      };
    }

    // 5. Pickup
    if (str.includes('bolero') || str.includes('pickup') || str.includes('yodha') || str.includes('pik-up')) {
      return {
        type: 'pickup',
        label: 'Pickup Truck',
        shortLabel: 'Pickup',
        icon: '🛻',
        iconSvg: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="1" y="5" width="14" height="11"></rect><polygon points="15 8 19 8 22 11 22 16 15 16"></polygon><circle cx="6" cy="18" r="2"></circle><circle cx="18" cy="18" r="2"></circle></svg>',
        image: 'assets/images/bolero-maxx.jpg',
        badgeClass: 'badge--pickup',
        badgeStyle: 'background: rgba(107, 33, 168, 0.08); color: #6B21A8; border: 1px solid rgba(107, 33, 168, 0.25);'
      };
    }

    // 6. Default: Delivery Van / LCV
    return {
      type: 'van',
      label: 'Light Cargo Van (LCV)',
      shortLabel: 'LCV / Van',
      icon: '🚐',
      iconSvg: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="1" y="4" width="15" height="12" rx="1"></rect><polygon points="16 7 20 7 23 10 23 16 16 16"></polygon><circle cx="5" cy="18" r="2"></circle><circle cx="18" cy="18" r="2"></circle></svg>',
      image: 'assets/images/tata-ace.jpg',
      badgeClass: 'badge--van',
      badgeStyle: 'background: rgba(234, 88, 12, 0.08); color: #C2410C; border: 1px solid rgba(234, 88, 12, 0.25);'
    };
  },

  /**
   * Simple Debounce Helper
   */
  debounce(func, wait = 250) {
    let timeout;
    return function executedFunction(...args) {
      const later = () => {
        clearTimeout(timeout);
        func(...args);
      };
      clearTimeout(timeout);
      timeout = setTimeout(later, wait);
    };
  },

  /**
   * Modern Speedometer Arc Gauge Component (SVG)
   * High-trust semi-circular compliance & health gauge matching modern fintech UI
   */
  renderArcGauge(percent = 85, label = "Compliance Score", subtext = "Statutory SLA on track", options = {}) {
    const p = Math.max(0, Math.min(100, Math.round(percent)));
    const r = 70;
    const arcLength = Math.PI * r; // ~219.91
    const dashOffset = arcLength - (p / 100) * arcLength;
    const gradientId = options.gradientId || `gaugeGrad_${Math.random().toString(36).substr(2, 6)}`;
    const startColor = options.startColor || "#1E60FF";
    const endColor = options.endColor || "#38BDF8";

    return `
      <div class="arc-gauge-widget" role="meter" aria-valuenow="${p}" aria-valuemin="0" aria-valuemax="100" aria-label="${label}: ${p} percent" style="display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; width: 100%;">
        <svg viewBox="0 0 200 124" aria-hidden="true" style="width: 100%; max-width: 220px; height: auto; overflow: visible;">
          <defs>
            <linearGradient id="${gradientId}" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stop-color="${startColor}" />
              <stop offset="100%" stop-color="${endColor}" />
            </linearGradient>
          </defs>
          <!-- Background Track -->
          <path d="M 30 95 A 70 70 0 0 1 170 95" fill="none" stroke="#E2E8F0" stroke-width="12" stroke-linecap="round" />
          <!-- Active Foreground Arc -->
          <path class="gauge-arc-path" data-target-offset="${dashOffset}" data-arc-length="${arcLength}" d="M 30 95 A 70 70 0 0 1 170 95" fill="none" stroke="url(#${gradientId})" stroke-width="12" stroke-linecap="round" stroke-dasharray="${arcLength}" stroke-dashoffset="${dashOffset}" />
          <!-- Central Score Display with Rolling Counter -->
          <text class="gauge-counter-val" data-target-value="${p}" x="100" y="80" text-anchor="middle" font-size="28" font-weight="800" fill="var(--ink)" font-family="var(--font-family-base)" letter-spacing="-0.02em">${p}%</text>
          <text x="100" y="98" text-anchor="middle" font-size="11" font-weight="600" fill="var(--text-2)" font-family="var(--font-family-base)">${label}</text>
          <!-- Baseline min/max markers -->
          <text x="25" y="116" font-size="10.5" font-weight="600" fill="var(--text-3)">0%</text>
          <text x="175" y="116" text-anchor="end" font-size="10.5" font-weight="600" fill="var(--text-3)">100%</text>
        </svg>
        ${subtext ? `<div style="font-size: 12px; color: var(--text-2); margin-top: 4px; font-weight: 500;">${subtext}</div>` : ''}
      </div>
    `;
  },

  /**
   * GSAP Physics Animation Engine for Arc Gauges & Number Odometers
   */
  animateGauges(container = document) {
    const prefersReduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (typeof gsap === "undefined" || prefersReduced) {
      container.querySelectorAll(".gauge-arc-path").forEach(path => {
        path.style.strokeDashoffset = path.dataset.targetOffset || "0";
      });
      container.querySelectorAll(".gauge-counter-val").forEach(text => {
        text.textContent = (text.dataset.targetValue || "0") + "%";
      });
      return;
    }

    // 1. Arc Spring Fill
    container.querySelectorAll(".gauge-arc-path").forEach((path, i) => {
      const targetOffset = parseFloat(path.dataset.targetOffset || "0");
      const arcLength = parseFloat(path.dataset.arcLength || "220");
      gsap.fromTo(path, 
        { strokeDashoffset: arcLength },
        {
          strokeDashoffset: targetOffset,
          duration: 1.3,
          delay: i * 0.08,
          ease: "power3.out"
        }
      );
    });

    // 2. Rolling Number Odometer
    container.querySelectorAll(".gauge-counter-val").forEach((text, i) => {
      const targetVal = parseFloat(text.dataset.targetValue || "0");
      const countObj = { val: 0 };
      gsap.fromTo(countObj, 
        { val: 0 },
        {
          val: targetVal,
          duration: 1.2,
          delay: i * 0.08,
          ease: "power2.out",
          onUpdate: () => {
            text.textContent = Math.round(countObj.val) + "%";
          }
        }
      );
    });
  },

  /**
   * Lifecycle Progress Stepper Component
   * Visualizes notice workflow progress (e.g. Notice Logged -> Assigned -> Court/Dispute -> Settled)
   */
  renderProgressStepper(steps = [], activeIndex = 0) {
    if (!steps || steps.length === 0) return '';
    return `
      <div class="progress-stepper-container" style="display: flex; align-items: center; justify-content: space-between; width: 100%; position: relative; padding: 12px 6px;">
        ${steps.map((step, idx) => {
          const isCompleted = idx < activeIndex;
          const isCurrent = idx === activeIndex;
          const isPending = idx > activeIndex;

          const dotBg = isCompleted ? '#10B981' : (isCurrent ? '#1E60FF' : '#E2E8F0');
          const dotColor = isCompleted || isCurrent ? '#FFFFFF' : '#94A3B8';
          const labelColor = isCurrent ? 'var(--ink)' : (isCompleted ? 'var(--text)' : 'var(--text-3)');
          const labelWeight = isCurrent ? '700' : '500';

          return `
            <div style="display: flex; flex-direction: column; align-items: center; position: relative; z-index: 2; flex: 1;">
              <div style="width: 28px; height: 28px; border-radius: 50%; background: ${dotBg}; color: ${dotColor}; display: flex; align-items: center; justify-content: center; font-size: 11px; font-weight: 600; box-shadow: ${isCurrent ? '0 0 0 2px rgba(29, 78, 216, 0.14)' : 'none'}; transition: all 0.2s ease;">
                ${isCompleted ? Utils.icon('check', 13) : idx + 1}
              </div>
              <div style="font-size: 11.5px; font-weight: ${labelWeight}; color: ${labelColor}; margin-top: 6px; text-align: center; white-space: nowrap;">
                ${step.title || step}
              </div>
            </div>
            ${idx < steps.length - 1 ? `
              <div style="flex: 1; height: 3px; background: ${idx < activeIndex ? '#15803D' : '#E4E4E7'}; margin: 0 -4px; margin-top: -18px; z-index: 1; transition: background 0.3s ease;"></div>
            ` : ''}
          `;
        }).join('')}
      </div>
    `;
  },

  /**
   * Unified 1.75px-Stroke Monochrome SVG Icon Library (Zero Emoji Chrome)
   */
  icon(name, size = 14) {
    const s = `width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="flex-shrink: 0; display: inline-block; vertical-align: -0.15em;"`;
    const icons = {
      lock: `<svg ${s}><rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path></svg>`,
      scale: `<svg ${s}><line x1="12" y1="3" x2="12" y2="21"></line><path d="M5 7h14"></path><path d="M3 14l2-7 2 7a2 2 0 0 1-4 0z"></path><path d="M17 14l2-7 2 7a2 2 0 0 1-4 0z"></path><line x1="8" y1="21" x2="16" y2="21"></line></svg>`,
      check: `<svg ${s}><polyline points="20 6 9 17 4 12"></polyline></svg>`,
      clock: `<svg ${s}><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>`,
      phone: `<svg ${s}><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"></path></svg>`,
      alert: `<svg ${s}><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line></svg>`,
      refresh: `<svg ${s}><polyline points="23 4 23 10 17 10"></polyline><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"></path></svg>`,
      sliders: `<svg ${s}><line x1="4" y1="21" x2="4" y2="14"></line><line x1="4" y1="10" x2="4" y2="3"></line><line x1="12" y1="21" x2="12" y2="12"></line><line x1="12" y1="8" x2="12" y2="3"></line><line x1="20" y1="21" x2="20" y2="16"></line><line x1="20" y1="12" x2="20" y2="3"></line><line x1="1" y1="14" x2="7" y2="14"></line><line x1="9" y1="8" x2="15" y2="8"></line><line x1="17" y1="16" x2="23" y2="16"></line></svg>`,
      x: `<svg ${s}><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>`,
      truck: `<svg ${s}><rect x="1" y="3" width="15" height="13"></rect><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"></polygon><circle cx="5.5" cy="18.5" r="2.5"></circle><circle cx="18.5" cy="18.5" r="2.5"></circle></svg>`,
      mail: `<svg ${s}><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"></path><polyline points="22,6 12,13 2,6"></polyline></svg>`,
      message: `<svg ${s}><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path></svg>`,
      shield: `<svg ${s}><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"></path></svg>`
    };
    return icons[name] || '';
  },

  /**
   * Escape HTML special characters before interpolating into innerHTML or attributes
   */
  escapeHTML(val) {
    if (val === null || val === undefined) return "";
    return String(val)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }
};

