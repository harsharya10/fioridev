sap.ui.define([
  "sap/ui/core/mvc/Controller",
  "sap/ui/model/Filter",
  "sap/ui/model/FilterOperator",
  "sap/m/MessageBox",
  "sap/ui/core/Fragment",
  "sap/ui/model/odata/v2/ODataModel",
  "sap/m/VariantItem",
  "sap/ui/table/Table",
  "sap/ui/table/Column",
  "sap/m/Token",
  "sap/m/Label",
  "sap/m/Text"
], function (
  Controller,
  Filter,
  FilterOperator,
  MessageBox,
  Fragment,
  ODataModel,
  VariantItem,
  UiTable,
  UiColumn,
  Token,
  Label,
  Text
) {
  "use strict";

  /** Candidate fields (resolved from metadata at runtime) */
  var VH_FIELDS = {
    DOC: ["BELNR", "AccountingDocument", "InvNo", "DocumentNumber"],
    // Expanded candidate list for company code resolution
    BUKRS: ["BUKRS", "CompanyCode", "CompCode", "Bukrs", "Bukr", "CoCode"]
  };

  // === Local persistence namespace for sap.m.VariantManagement ===
  var LS_KEY = "ZFI_EINV_MVM_V1";

  // Helpers for BELNR
  function _isValidBelnrRaw(value) {
    return /^[0-9]{1,10}$/.test((value || "").trim());
  }
  function _pad10(value) {
    return (value || "").trim().padStart(10, "0");
  }

  // Date helpers
  function _startOfDay(date) {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0);
  }
  function _nextDay(date) {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1, 0, 0, 0, 0);
  }

  return Controller.extend("com.sap.atlascopco.zfieinvoicingcn.controller.Main", {
    /* ====================== */
    /* INIT                  */
    /* ====================== */
    onInit: function () {
      // UI model
      var oUImodel = new sap.ui.model.json.JSONModel({
        fileFormat: "DOM",
        isExport: false,
        companyName: "" // capture selected company *name* from VH (only used if code is empty)
      });
      this.getView().setModel(oUImodel, "ui");

      // Ensure FilterBar dropdown shows DOM
      var oFormat = this.byId("fbFormat");
      if (oFormat) {
        oFormat.setSelectedKey("DOM");
      }
      this._applyColumnsForFormat(this.byId("stDomestic"));
      this._applyColumnsForFormat(this.byId("stExport"));

      // Variant Management — boot + dirty markers
      this._oVM = this.byId("vm");
      if (this._oVM) {
        this._bootVariants();            // <<< CHANGED: now enforces Default on every load & executes if flagged
        this._wireVariantDirtyMarkers();
      }

      setTimeout(function () {
        var oFormat2 = this.byId("fbFormat");
        var oUI2 = this.getView().getModel("ui");
        if (oFormat2 && !oFormat2.getSelectedKey()) {
          oFormat2.setSelectedKey("DOM");
        }
        if (oUI2 && !oUI2.getProperty("/fileFormat")) {
          oUI2.setProperty("/fileFormat", "DOM");
          oUI2.setProperty("/isExport", false);
        }
        // Optional: immediately apply columns so UI looks right
        this._applyColumnsForFormat(this.byId("stDomestic"));
        this._applyColumnsForFormat(this.byId("stExport"));
      }.bind(this), 0);

      // SmartTables hooks
      var oStDom = this.byId("stDomestic");
      var oStExp = this.byId("stExport");
      if (oStDom) {
        oStDom.attachBeforeRebindTable(this._onBeforeRebindTable, this);
        // Ensure inner table layout supports scrolling correctly
        oStDom.attachInitialise(this._onSmartTableInitialised, this);
      }
      if (oStExp) {
        oStExp.attachBeforeRebindTable(this._onBeforeRebindTable, this);
        oStExp.attachInitialise(this._onSmartTableInitialised, this);
      }

      // Initially grey out (overlay) both tables until user presses Go
      this._setTablesOverlay(true, true);

      // Company Code service model (fallback creation if not provided by manifest)
      var companyModel = this.getOwnerComponent().getModel("companyModel");
      if (!companyModel) {
        companyModel = new ODataModel("/sap/opu/odata/sap/API_COMPANYCODE_SRV/", {
          json: true,
          useBatch: true,
          refreshAfterChange: true,
          defaultCountMode: "Inline",
          loadMetadataAsync: true,
          messageScope: "BusinessObject"
        });
        this.getOwnerComponent().setModel(companyModel, "companyModel");
      }

      // Global OData error handling (requestFailed + batchRequestFailed)
      this._initODataErrorHandling();

      // Guard for singleton modal errors
      this._errOpen = false;

      // Programmatically listen for Company Code typing to clear companyName and keep overlays
      var oBukrs = this.byId("fbBukrs");
      if (oBukrs) {
        oBukrs.attachChange(this._onBukrsUserChange, this);
        if (oBukrs.attachLiveChange) {
          oBukrs.attachLiveChange(this._onBukrsUserChange, this);
        }
      }

      // === Grey out tables whenever ANY filter changes (until user presses Go) ===
      [
        this.byId("fbBukrs"),          // Company Code
        this.byId("fbPeriod"),         // Period
        this.byId("fbYear"),           // Fiscal Year
        this.byId("fbDrs"),            // Document Date range
        this.byId("multiDocNoRange"),  // Document Number (MultiInput)
        this.byId("fbFormat")          // File Format (DOM/EXP)
      ].forEach(this._armDisableOnChange.bind(this));
    },

    // When user types/changes BUKRS, make code authoritative and keep tables disabled until Go
    _onBukrsUserChange: function () {
      var oUI = this.getView().getModel("ui");
      if (oUI) oUI.setProperty("/companyName", ""); // code wins; ignore stale name
      this._setTablesOverlay(true, true);
    },

    onSTInit: function (oEvent) {
      var oInner = oEvent.getSource().getTable();
      if (oInner && oInner.setSelectionMode) {
        oInner.setSelectionMode(sap.ui.table.SelectionMode.None);
        oInner.setEnableSelectAll(false);
      }
    },

    _onSmartTableInitialised: function (oEvent) {
      var oST = oEvent.getSource();
      var oInner = oST && oST.getTable && oST.getTable();
      if (oInner) {
        // Improve scrolling/height calculation
        if (oInner.setVisibleRowCountMode && sap.ui.table.VisibleRowCountMode) {
          oInner.setVisibleRowCountMode(sap.ui.table.VisibleRowCountMode.Auto);
          if (oInner.setMinAutoRowCount) oInner.setMinAutoRowCount(8);
        }
        // Trigger a layout after rows update to ensure proper scrollbar
        oInner.attachEventOnce("rowsUpdated", function () {
          setTimeout(function () {
            if (oInner.invalidate) oInner.invalidate();
          }, 0);
        });
      }

      // Apply columns for current format after SmartTable is ready
      setTimeout(function () {
        this._applyColumnsForFormat(oST);
        this._hookDataReceivedOnce && this._hookDataReceivedOnce(oST);
      }.bind(this), 0);
    },

    onFileFormatChange: function (oEvent) {
      var sKey = oEvent.getSource().getSelectedKey();
      var oUI = this.getView().getModel("ui");
      if (oUI) {
        oUI.setProperty("/fileFormat", sKey);
        oUI.setProperty("/isExport", sKey === "EXP");
      }
      this._applyColumnsForFormat(this.byId("stDomestic"));
      this._applyColumnsForFormat(this.byId("stExport"));

      // Deactivate (grey out) BOTH tables on format switch. Activation only on Go.
      this._setTablesOverlay(true, true);

      // Adjust visibility per format WITHOUT rebind & kick a layout pass
      this._syncTableVisibilityByFormat();
      this._scheduleLayoutFix();
    },

    /* ====================== */
    /* SmartTable hooks      */
    /* ====================== */
    _onBeforeRebindTable: function (oEvent) {
      // 1) Keep your existing column toggling logic
      this._applyColumnsForFormat(oEvent.getSource());

      // 2) Enforce NO selection on the inner table
      var oInner = oEvent.getSource().getTable();
      if (oInner && oInner.setSelectionMode) {
        oInner.setSelectionMode(sap.ui.table.SelectionMode.None);
        oInner.setEnableSelectAll(false);
      }

      // 3) IMPORTANT: inject our filters into the binding parameters
      var mParams = oEvent.getParameter("bindingParams");
      if (!mParams) { return; }

      // Ensure filters array exists and mutate the SAME array instance
      mParams.filters = mParams.filters || [];

      var aBuilt = this._buildFilters() || [];
      if (aBuilt.length) {
        Array.prototype.push.apply(mParams.filters, aBuilt);
      }
      // NOTE: Do NOT reassign or write back a new array. Keep the instance.
    },

    // Resolve ALL present company code fields on the active entity (no blind fallback)
    _getResolvedCompanyFieldsAll: function () {
      var info = this._getActiveSTBindingInfo();
      if (!info) return [];
      var present = this._resolveFields(info.model, info.entitySet, VH_FIELDS.BUKRS);
      return present; // array of existing property names
    },

    // Resolve company *name* property from metadata (may be null)
    _getResolvedCompanyNameField: function () {
      var CANDIDATES = ["CompanyCodeName", "CompanyName", "CompCodeName", "Name"];
      var info = this._getActiveSTBindingInfo();
      if (!info) return null;
      return this._resolveField(info.model, info.entitySet, CANDIDATES); // may return null
    },

    _applyColumnsForFormat: function (oSmartTable) {
      if (!oSmartTable) return;
      var oUI = this.getView().getModel("ui");
      var bIsExport = !!(oUI && oUI.getProperty("/isExport"));
      var oInner = oSmartTable.getTable && oSmartTable.getTable();
      if (!oInner || typeof oInner.getColumns !== "function") {
        setTimeout(function () {
          this._applyColumnsForFormat(oSmartTable);
        }.bind(this), 50);
        return;
      }
      this._setColumnVisibleByProperty(oSmartTable, "LocalExport", !bIsExport);
      this._setColumnVisibleByProperty(oSmartTable, "ExportSpecificField", bIsExport);
      this._setTemplateEnabledByProperty(oSmartTable, "SomeEditableProp", !bIsExport);
    },

    _setColumnVisibleByProperty: function (oSmartTable, sProperty, bVisible) {
      var oInner = oSmartTable.getTable();
      var aCols = oInner.getColumns ? oInner.getColumns() : [];
      aCols.forEach(function (oCol) {
        var mP13n = oCol.data("p13nData") || {};
        var aLead = (mP13n.leadingProperty || "")
          .split(",")
          .map(function (s) { return s.trim(); })
          .filter(Boolean);
        var sKey = mP13n.columnKey || mP13n.property || "";
        var bMatch = aLead.includes(sProperty) || sKey === sProperty;
        if (bMatch && typeof oCol.setVisible === "function") {
          oCol.setVisible(!!bVisible);
        }
      });
    },

    _setTemplateEnabledByProperty: function (oSmartTable, sProperty, bEnabled) {
      var oInner = oSmartTable.getTable();
      var aCols = oInner.getColumns ? oInner.getColumns() : [];
      aCols.forEach(function (oCol) {
        var mP13n = oCol.data("p13nData") || {};
        var aLead = (mP13n.leadingProperty || "")
          .split(",")
          .map(function (s) { return s.trim(); })
          .filter(Boolean);
        var sKey = mP13n.columnKey || mP13n.property || "";
        var bMatch = aLead.includes(sProperty) || sKey === sProperty;
        if (bMatch) {
          var oTemplate = oCol.getTemplate && oCol.getTemplate();
          if (oTemplate) {
            if (typeof oTemplate.setEnabled === "function") {
              oTemplate.setEnabled(!!bEnabled);
            } else if (typeof oTemplate.setEditable === "function") {
              oTemplate.setEditable(!!bEnabled);
            }
          }
        }
      });
    },

    /* ====================== */
    /* Utility helpers       */
    /* ====================== */
    _getCtrl: function (id) {
      if (!id) return undefined;
      return this.byId(id) || sap.ui.getCore().byId(id) || undefined;
    },

    _debounce: function (fn, wait) {
      var t;
      return function () {
        clearTimeout(t);
        var ctx = this, args = arguments;
        t = setTimeout(function () { fn.apply(ctx, args); }, wait);
      };
    },

    _getFormat: function () {
      var fileFormatInput = this._getCtrl("fbFormat");
      return (fileFormatInput && fileFormatInput.getSelectedKey ? fileFormatInput.getSelectedKey() : "DOM") || "DOM";
    },

    _scheduleLayoutFix: function () {
      // Give UI5 a tick to render, then invalidate tables to recalc heights/scrollbars
      setTimeout(function () {
        ["stDomestic", "stExport"].forEach(function (id) {
          var st = this.byId(id);
          var t = st && st.getTable && st.getTable();
          if (t && t.invalidate) t.invalidate();
        }.bind(this));
      }.bind(this), 0);
    },

    /* ====================== */
    /* Overlay + visibility  */
    /* ====================== */
    _setTablesOverlay: function (bDomOverlay, bExpOverlay) {
      var stDom = this.byId("stDomestic");
      var stExp = this.byId("stExport");
      var tDom = stDom && stDom.getTable && stDom.getTable();
      var tExp = stExp && stExp.getTable && stExp.getTable();

      if (tDom && typeof tDom.setShowOverlay === "function") {
        tDom.setShowOverlay(!!bDomOverlay);
      }
      if (tExp && typeof tExp.setShowOverlay === "function") {
        tExp.setShowOverlay(!!bExpOverlay);
      }
    },

    _syncTableVisibilityByFormat: function () {
      var fmt = this._getFormat();
      var stDom = this.byId("stDomestic");
      var stExp = this.byId("stExport");
      if (stDom) stDom.setVisible(fmt === "DOM");
      if (stExp) stExp.setVisible(fmt === "EXP");
    },

    /* ====================== */
    /* Overlay helpers       */
    /* ====================== */
    /** Grey out both tables until user clicks Go */
    _disableTablesUntilGo: function () {
      this._setTablesOverlay(true, true);
    },

    /** Arm a filter control so that any change greys out tables */
    _armDisableOnChange: function (oCtrl) {
      if (!oCtrl || !oCtrl.attachEvent || oCtrl.data("__armDone")) return;
      var that = this;

      // Common events that indicate the filter value changed
      ["change", "liveChange", "selectionChange", "select"].forEach(function (evt) {
        try { oCtrl.attachEvent(evt, function () { that._disableTablesUntilGo(); }); } catch (e) { /* ignore */ }
      });

      // MultiInput tokens
      if (typeof oCtrl.attachTokenUpdate === "function") {
        oCtrl.attachTokenUpdate(function () { that._disableTablesUntilGo(); });
      }

      // Mark as wired
      oCtrl.data("__armDone", true);
    },

    /* ====================== */
    /* Filters               */
    /* ====================== */
    _buildFilters: function () {
      var fileFormat = this._getFormat();
      var dateFieldName = (fileFormat === "DOM") ? "DocDate" : "InvDate";
      var docFieldName = "InvNo"; // default, will try to resolve from metadata below
      var allFilters = [];

      // Resolve the actual document field from metadata (safe for DOM/EXP differences)
      var bindingInfo = this._getActiveSTBindingInfo();
      var resolvedDocField = docFieldName;
      try {
        if (bindingInfo) {
          var docResolved = this._resolveField(bindingInfo.model, bindingInfo.entitySet, VH_FIELDS.DOC);
          if (docResolved) resolvedDocField = docResolved;
        }
      } catch (e) { /* ignore */ }

      var companyCodeInput = this._getCtrl("fbBukrs");
      var periodInput = this._getCtrl("fbPeriod");
      var fiscalYearInput = this._getCtrl("fbYear");
      var dateRangeInput = this._getCtrl("fbDrs");
      var docNumberMultiInp = this._getCtrl("multiDocNoRange");

      // === Company filter: CODE takes precedence over NAME ===
      var oUI = this.getView().getModel("ui");
      var companyNameValue = (oUI && oUI.getProperty("/companyName")) || "";
      var companyCodeValue = (companyCodeInput && companyCodeInput.getValue ? companyCodeInput.getValue() : "").trim();

      if (companyCodeValue) {
        // Resolve all valid company-code fields present on the active entity
        var presentFields = this._getResolvedCompanyFieldsAll(); // []

        if (presentFields.length) {
          // Build OR across all present fields (safe for differences between DOM/EXP entities)
          var perField = presentFields.map(function (f) {
            return new Filter(f, FilterOperator.EQ, companyCodeValue);
          });
          allFilters.push(new Filter({ filters: perField, and: false }));
        } else {
          // Robust fallback: pick the first available among common names
          var bi = this._getActiveSTBindingInfo();
          var fallbackField = bi
            ? (this._resolveField(bi.model, bi.entitySet, ["CompCode", "CompanyCode", "BUKRS"]) || "CompCode")
            : "CompCode";
          allFilters.push(new Filter(fallbackField, FilterOperator.EQ, companyCodeValue));
        }
      } else if (companyNameValue) {
        var companyNameField = this._getResolvedCompanyNameField(); // may be null
        if (companyNameField) {
          allFilters.push(new Filter(companyNameField, FilterOperator.EQ, companyNameValue));
        }
      }

      // Period
      var periodValue = (periodInput && periodInput.getValue ? periodInput.getValue() : "").trim();
      if (periodValue) {
        allFilters.push(new Filter("Period", FilterOperator.EQ, periodValue.padStart(2, "0")));
      }

      // Fiscal Year
      var fiscalYearValue = (fiscalYearInput && fiscalYearInput.getValue ? fiscalYearInput.getValue() : "").trim();
      if (fiscalYearValue) {
        allFilters.push(new Filter("FiscalYr", FilterOperator.EQ, fiscalYearValue));
      }

      // Document Number tokens — use the resolved property name
      var docNumberFilter = this._buildDocNoFiltersFromMultiInput(docNumberMultiInp, resolvedDocField);
      if (docNumberFilter) {
        allFilters.push(docNumberFilter);
      }

      // Date range — **top-level simple filters** (no nested AND)
      var dateFrom = dateRangeInput && dateRangeInput.getDateValue && dateRangeInput.getDateValue();
      var dateTo = dateRangeInput && dateRangeInput.getSecondDateValue && dateRangeInput.getSecondDateValue();

      if (dateFrom && dateTo) {
        allFilters.push(new Filter(dateFieldName, FilterOperator.GE, _startOfDay(dateFrom)));
        allFilters.push(new Filter(dateFieldName, FilterOperator.LT, _nextDay(dateTo)));
      } else if (dateFrom) {
        allFilters.push(new Filter(dateFieldName, FilterOperator.GE, _startOfDay(dateFrom)));
        allFilters.push(new Filter(dateFieldName, FilterOperator.LT, _nextDay(dateFrom)));
      }
      return allFilters;
    },

    _buildDocNoFiltersFromMultiInput: function (docNumberMultiInput, propertyName) {
      if (!docNumberMultiInput || typeof docNumberMultiInput.getTokens !== "function") return null;
      var docNumberTokens = docNumberMultiInput.getTokens() || [];
      var perTokenFilters = [];
      var FO = FilterOperator;

      function normalize(raw) {
        if (!raw) return null;
        var trimmed = String(raw).trim();
        if (!_isValidBelnrRaw(trimmed)) return null;
        return _pad10(trimmed);
      }

      function filterFromRange(range) {
        if (!range) return null;
        var operation = range.operation || range.op;
        var norm1 = normalize((range.value1 ?? range.value) || "");
        var norm2 = normalize(range.value2 || "");
        switch (operation) {
          case "EQ": return norm1 ? new Filter(propertyName, FO.EQ, norm1) : null;
          case "BT": return (norm1 && norm2) ? new Filter(propertyName, FO.BT, norm1, norm2) : null;
          case "GE": return norm1 ? new Filter(propertyName, FO.GE, norm1) : null;
          case "LE": return norm1 ? new Filter(propertyName, FO.LE, norm1) : null;
          default: return null;
        }
      }

      function filterFromText(text) {
        var value = (text || "").trim();
        if (!value) return null;
        if (value.includes("..")) {
          var parts = value.split("..");
          var fromVal = normalize(parts[0] || "");
          var toVal = normalize(parts[1] || "");
          if (fromVal && toVal) return new Filter(propertyName, FO.BT, fromVal, toVal);
          if (fromVal && !toVal) return new Filter(propertyName, FO.GE, fromVal);
          if (!fromVal && toVal) return new Filter(propertyName, FO.LE, toVal);
          return null;
        }
        var single = normalize(value);
        return single ? new Filter(propertyName, FO.EQ, single) : null;
      }

      docNumberTokens.forEach(function (token) {
        var rangeData = token.data("range") || token.data("rangeData");
        var tokenFilter = rangeData
          ? filterFromRange(rangeData)
          : filterFromText(token.getText ? token.getText().trim() : "");
        if (tokenFilter) perTokenFilters.push(tokenFilter);
      });

      if (!perTokenFilters.length) return null;
      return (perTokenFilters.length === 1) ? perTokenFilters[0] : new Filter(perTokenFilters, /*and*/ false);
    },

    /* ====================== */
    /* Validation            */
    /* ====================== */
    _validateFB: function () {
      var companyCodeInput = this._getCtrl("fbBukrs");
      var periodInput = this._getCtrl("fbPeriod");
      var fiscalYearInput = this._getCtrl("fbYear");
      var dateRangeInput = this._getCtrl("fbDrs");
      var fileFormatInput = this._getCtrl("fbFormat");
      var docNumberInput = this._getCtrl("multiDocNoRange");

      [companyCodeInput, periodInput, fiscalYearInput, dateRangeInput, fileFormatInput, docNumberInput].forEach(function (c) {
        if (c && c.setValueState) { c.setValueState("None"); c.setValueStateText && c.setValueStateText(""); }
      });

      if (!companyCodeInput) { MessageBox.error("Missing control: Company Code."); return false; }

      var companyCodeValue = (companyCodeInput.getValue() || "").trim();
      if (!companyCodeValue) {
        companyCodeInput.setValueState("Error");
        companyCodeInput.setValueStateText("Enter a 4-character Company Code.");
        MessageBox.error("Company Code must be provided.");
        return false;
      }
      if (!/^[A-Za-z0-9]{4}$/.test(companyCodeValue)) {
        companyCodeInput.setValueState("Error");
        companyCodeInput.setValueStateText("Company Code must be 4 alphanumeric (A–Z/0–9).");
        MessageBox.error("Company Code must be 4 alphanumeric.");
        return false;
      }

      if (!dateRangeInput || !dateRangeInput.getDateValue) {
        MessageBox.error("Missing control: Document Date.");
        return false;
      }
      var dateFrom = dateRangeInput.getDateValue();
      if (!dateFrom) {
        dateRangeInput.setValueState("Error");
        dateRangeInput.setValueStateText("Select a Document Date (from).");
        MessageBox.error("Select a Document Date (from).");
        return false;
      }

      if (!fileFormatInput || !fileFormatInput.getSelectedKey) {
        MessageBox.error("Missing control: File Format.");
        return false;
      }
      var selectedFormat = fileFormatInput.getSelectedKey();
      if (!(selectedFormat === "DOM" || selectedFormat === "EXP")) {
        fileFormatInput.setValueState("Error");
        fileFormatInput.setValueStateText("Choose File Format (Domestic/Export).");
        MessageBox.error("Choose File Format (Domestic/Export).");
        return false;
      }

      // DocNo tokens soft validation
      if (docNumberInput) {
        var allDocNumberTokensValid = (docNumberInput.getTokens() || []).every(function (token) {
          var rangeData = token.data("range") || token.data("rangeData");
          if (rangeData) {
            var op = rangeData.operation || rangeData.op;
            var v1 = (rangeData.value1 ?? rangeData.value) || "";
            var v2 = rangeData.value2 || "";
            if (op === "EQ" && v1) return _isValidBelnrRaw(v1);
            if (op === "GE" && v1) return _isValidBelnrRaw(v1);
            if (op === "LE" && v1) return _isValidBelnrRaw(v1);
            if (op === "BT" && v1 && v2) return _isValidBelnrRaw(v1) && _isValidBelnrRaw(v2);
            return true;
          }
          var text = token.getText ? token.getText().trim() : "";
          if (!text) return true;
          if (text.includes("..")) {
            var parts = text.split(".."), left = parts[0], right = parts[1];
            if (left && right) return _isValidBelnrRaw(left) && _isValidBelnrRaw(right);
            if (left && !right) return _isValidBelnrRaw(left);
            if (!left && right) return _isValidBelnrRaw(right);
            return false;
          }
          return _isValidBelnrRaw(text);
        });
        if (!allDocNumberTokensValid) {
          docNumberInput.setValueState("Warning");
          docNumberInput.setValueStateText("Use 1–10 digits or ranges like 1800000000..1899999999.");
        } else {
          docNumberInput.setValueState("None");
        }
      }

      return true;
    },

    /* ====================== */
    /* Go (FilterBar search) */
    /* ====================== */
    _readCompanyExistence: function (sCompanyCode) {
      return new Promise(function (resolve) {
        var oModel = this.getOwnerComponent().getModel("companyModel");
        if (!oModel) return resolve({ ok: false, reason: "NO_MODEL" });
        oModel.read("/A_CompanyCode", {
          urlParameters: { "$top": 1, "$select": "CompanyCode" },
          filters: [new Filter("CompanyCode", FilterOperator.EQ, sCompanyCode)],
          success: function (data) {
            resolve({ ok: !!(data && data.results && data.results.length > 0) });
          },
          error: function () {
            resolve({ ok: false, reason: "SERVICE_ERROR" });
          }
        });
      }.bind(this));
    },

    _checkCompanyCodeExists: function (code) {
      return this._readCompanyExistence(code);
    },

    onFBSearch: async function () {
      if (!this._validateFB()) return;

      var companyCodeInput = this._getCtrl("fbBukrs");
      var code = (companyCodeInput && companyCodeInput.getValue()) || "";
      if (code) {
        if (companyCodeInput) companyCodeInput.setBusy(true);
        const { ok, reason } = await this._checkCompanyCodeExists(code);
        if (companyCodeInput) companyCodeInput.setBusy(false);

        if (!ok) {
          MessageBox.error("Wrong company code provided. Please select a valid Company Code.", {
            onClose: function () { companyCodeInput && companyCodeInput.focus(); }
          });
          if (companyCodeInput) {
            companyCodeInput.setValueState("Error");
            companyCodeInput.setValueStateText(
              reason === "SERVICE_ERROR"
                ? "Could not validate Company Code (service error)."
                : "Company Code does not exist."
            );
          }
          return;
        }

        companyCodeInput.setValueState("None");
        companyCodeInput.setValueStateText("");
      }

      var format = this._getFormat();
      var tableDom = this.byId("stDomestic");
      var tableExp = this.byId("stExport");

      if (format === "DOM") {
        if (tableDom) { tableDom.setVisible(true); tableDom.rebindTable(); }
        if (tableExp) { tableExp.setVisible(false); }
        // Activate Domestic, keep Export greyed
        this._setTablesOverlay(false, true);
      } else {
        if (tableExp) { tableExp.setVisible(true); tableExp.rebindTable(); }
        if (tableDom) { tableDom.setVisible(false); }
        // Activate Export, keep Domestic greyed
        this._setTablesOverlay(true, false);
      }

      // After visibility/overlay changes, fix layout for scrolling
      this._scheduleLayoutFix();

      // <<< CHANGED: Removed auto-save-on-Go to prevent overwriting saved variant content
      //              Variants are saved ONLY via VariantManagement Save/Save As.
      //
      // const sSelKey = this._oVM && this._oVM.getSelectedKey ? this._oVM.getSelectedKey() : "Standard";
      // if (sSelKey !== "Standard") {
      //   this._setVariantContent(sSelKey, this._collectPageState());
      //   this._oVM && this._oVM.setModified(false);
      // }
    },

    /* ===================================================== */
    /* Company Code Value Help (custom Dialog) + validation  */
    /* ===================================================== */
    _resetCompanyCodeDialog: function () {
      var oList = this.byId("companyVH--companyCodeList");
      var oSearch = this.byId("companyVH--companyCodeSearchField");

      if (oSearch && oSearch.setValue) {
        oSearch.setValue("");
        if (oSearch.setValueState) {
          oSearch.setValueState("None");
          oSearch.setValueStateText("");
        }
      }

      var oBinding = oList && oList.getBinding && oList.getBinding("items");
      if (oBinding) {
        oBinding.filter([], sap.ui.model.FilterType.Application);
        if (oBinding.update) { oBinding.update(); }
      }
    },

    onCompanyCodeVH: function () {
      if (!this._pCompanyVH) {
        this._pCompanyVH = Fragment.load({
          id: this.createId("companyVH"),
          name: "com.sap.atlascopco.zfieinvoicingcn.fragment.CompanyCodeVH",
          controller: this
        }).then(function (oDialog) {
          this.getView().addDependent(oDialog);
          var companyModel = this.getOwnerComponent().getModel("companyModel");
          oDialog.setModel(companyModel);
          oDialog.setModel(companyModel, "companyModel");
          return oDialog;
        }.bind(this));
      }
      this._pCompanyVH.then(function (oDialog) {
        this._resetCompanyCodeDialog();
        oDialog.open();
      }.bind(this));
    },

    _buildCompanyVHOrFilter: function (value) {
      return new Filter({
        filters: [
          new Filter("CompanyCode", FilterOperator.Contains, value),
          new Filter("CompanyCodeName", FilterOperator.Contains, value),
          new Filter("Country", FilterOperator.Contains, value)
        ],
        and: false
      });
    },

    onCompanyVHSearch: function (oEvent) {
      var value = oEvent.getParameter("value");
      this._applyCompanyVHFilter(value);
    },

    onCompanyVHLiveChange: function (oEvent) {
      var sValue = (oEvent.getParameter("value") || oEvent.getParameter("newValue") || "").trim();
      var oList = this.byId("companyVH--companyCodeList");
      var oBind = oList && oList.getBinding && oList.getBinding("items");
      if (!oBind) return;

      if (!sValue) {
        oBind.filter([], sap.ui.model.FilterType.Application);
        if (oBind.update) { oBind.update(); }

        var oSF = this.byId("companyVH--companyCodeSearchField");
        if (oSF && oSF.setValueState) {
          oSF.setValueState("None");
          oSF.setValueStateText("");
        }
        return;
      }

      if (!this._debouncedCompanyVHLive) {
        this._debouncedCompanyVHLive = this._debounce(function (value) {
          this._applyCompanyVHFilter(value);
        }.bind(this), 120);
      }
      this._debouncedCompanyVHLive(sValue);
    },

    _applyCompanyVHFilter: function (value) {
      var oList = this.byId("companyVH--companyCodeList");
      var oBind = oList && oList.getBinding && oList.getBinding("items");
      if (!oBind) return;

      if (!value) {
        oBind.filter([], sap.ui.model.FilterType.Application);
        if (oBind.update) { oBind.update(); }
        return;
      }

      oBind.filter(this._buildCompanyVHOrFilter(value), sap.ui.model.FilterType.Application);
    },

    onCompanyCodeListItemPress: function (oEvent) {
      var oPressedItem = oEvent.getParameter("listItem");
      var oBindingContext =
        oPressedItem && (oPressedItem.getBindingContext("companyModel") || oPressedItem.getBindingContext());
      var sCompanyCode = (oBindingContext && oBindingContext.getProperty) ? oBindingContext.getProperty("CompanyCode") : "";
      var sCompanyName = (oBindingContext && oBindingContext.getProperty) ? oBindingContext.getProperty("CompanyCodeName") : "";

      var oUI = this.getView().getModel("ui");
      if (oUI) { oUI.setProperty("/companyName", sCompanyName || ""); }

      var oCompanyCodeDialog = this.byId("companyVH--companyVHDialog");
      var oCompanyCodeInput = this._getCtrl("fbBukrs");
      if (sCompanyCode && oCompanyCodeInput) {
        oCompanyCodeInput.setValue(sCompanyCode);
        oCompanyCodeInput.setValueState("None");
        oCompanyCodeInput.setValueStateText("");
        this._validateCompanyCode(sCompanyCode);

        // Keep tables disabled after VH selection until user presses Go
        this._disableTablesUntilGo();
      }
      if (oCompanyCodeDialog) { oCompanyCodeDialog.close(); }
    },

    onCompanyCodeDialogCancel: function () {
      var oCompanyCodeDialog = this.byId("companyVH--companyVHDialog");
      if (oCompanyCodeDialog) { oCompanyCodeDialog.close(); }
    },

    _validateCompanyCode: function (sCompanyCode) {
      var oCompanyCodeInput = this._getCtrl("fbBukrs");
      var oCompanyModel = this.getOwnerComponent().getModel("companyModel");
      if (!oCompanyModel) {
        if (oCompanyCodeInput) {
          oCompanyCodeInput.setValueState("Error");
          oCompanyCodeInput.setValueStateText("Validation service not available.");
        }
        MessageBox.error("Validation service not available.");
        return;
      }
      if (oCompanyCodeInput) {
        oCompanyCodeInput.setBusy(true);
        oCompanyCodeInput.setValueState("None");
        oCompanyCodeInput.setValueStateText("");
      }

      this._readCompanyExistence(sCompanyCode).then(function (res) {
        if (oCompanyCodeInput && oCompanyCodeInput.setBusy) oCompanyCodeInput.setBusy(false);
        if (res.ok) {
          if (oCompanyCodeInput) { oCompanyCodeInput.setValueState("None"); oCompanyCodeInput.setValueStateText(""); }
        } else {
          if (oCompanyCodeInput) {
            oCompanyCodeInput.setValueState("Error");
            oCompanyCodeInput.setValueStateText(
              res.reason === "SERVICE_ERROR" ? "Could not validate Company Code (service error)." : "Company Code does not exist."
            );
          }
          MessageBox.error(
            res.reason === "SERVICE_ERROR" ? "Could not validate Company Code (service error)." : "Company Code does not exist."
          );
        }
      }.bind(this));
    },

    /* ===================================================== */
    /* Dynamic resolution helpers                            */
    /* ===================================================== */
    _getActiveSTBindingInfo: function () {
      var fileFormat = this._getFormat();
      var activeTable = (fileFormat === "DOM") ? this.byId("stDomestic") : this.byId("stExport");
      if (!activeTable) return null;

      var entitySet = activeTable.getEntitySet && activeTable.getEntitySet();
      if (!entitySet) return null;

      var model = activeTable.getModel && activeTable.getModel();
      if (!model) model = this.getView().getModel();
      if (!model) return null;

      return { model: model, entitySet: entitySet };
    },

    _resolveField: function (model, entitySet, candidates) {
      try {
        var metaModel = model && model.getMetaModel && model.getMetaModel();
        if (!metaModel) return null;

        var entitySetDef = metaModel.getODataEntitySet && metaModel.getODataEntitySet(entitySet);
        if (!entitySetDef) return null;

        var typeName = entitySetDef.entityType;
        var entityTypeDef = metaModel.getODataEntityType && metaModel.getODataEntityType(typeName);
        if (!entityTypeDef || !entityTypeDef.property) return null;

        var propNames = entityTypeDef.property.map(function (p) { return p.name; });
        for (var i = 0; i < candidates.length; i++) {
          if (propNames.indexOf(candidates[i]) >= 0) return candidates[i];
        }
      } catch (e) { /* ignore */ }
      return null;
    },

    _resolveFields: function (model, entitySet, candidates) {
      // return all candidates that exist on the entity
      var out = [];
      try {
        var metaModel = model && model.getMetaModel && model.getMetaModel();
        if (!metaModel) return out;
        var entitySetDef = metaModel.getODataEntitySet && metaModel.getODataEntitySet(entitySet);
        if (!entitySetDef) return out;
        var typeName = entitySetDef.entityType;
        var entityTypeDef = metaModel.getODataEntityType && metaModel.getODataEntityType(typeName);
        if (!entityTypeDef || !entityTypeDef.property) return out;
        var propNames = entityTypeDef.property.map(function (p) { return p.name; });
        candidates.forEach(function (c) { if (propNames.indexOf(c) >= 0) out.push(c); });
      } catch (e) { /* ignore */ }
      return out;
    },

    /* ===================================================== */
    /* Document Number VHD                                  */
    /* ===================================================== */
    _getVHDSearchQuery: function (valueHelpDialog, oEvent) {
      return (oEvent && (oEvent.getParameter("value") || "")) || valueHelpDialog.getBasicSearchText() || "";
    },

    onAccDocVH: function () {
      if (!this._pAccDocVHD) {
        this._pAccDocVHD = Fragment.load({
          name: "com.sap.atlascopco.zfieinvoicingcn.fragment.AccDocVH",
          controller: this
        }).then(function (valueHelpDialog) {
          this.getView().addDependent(valueHelpDialog);

          var bindingInfo = this._getActiveSTBindingInfo();
          if (!bindingInfo) {
            MessageBox.error("Cannot open value help: SmartTable binding not available.");
            return valueHelpDialog;
          }
          valueHelpDialog.setModel(bindingInfo.model);

          var docField = this._resolveField(bindingInfo.model, bindingInfo.entitySet, VH_FIELDS.DOC) || VH_FIELDS.DOC[0];
          this._vhResolved = { model: bindingInfo.model, path: "/" + bindingInfo.entitySet, DOC: docField };

          valueHelpDialog.setRangeKeyFields([{ key: docField, label: "Accounting Document" }]);
          valueHelpDialog.setTable(this._createAccDocTable());

          if (!this._bVHDSearchAttached) {
            this._bVHDSearchAttached = true;
            var handler = function (evt) {
              var query = this._getVHDSearchQuery(valueHelpDialog, evt);
              this._filterVHTable(valueHelpDialog, query);
            }.bind(this);

            if (typeof valueHelpDialog.attachSearch === "function") {
              valueHelpDialog.attachSearch(handler);
            } else {
              valueHelpDialog.attachEvent("search", handler);
            }
          }

          return valueHelpDialog;
        }.bind(this));
      }

      this._pAccDocVHD.then(function (valueHelpDialog) {
        valueHelpDialog.setTokens(this._docMI_ToTokensForVHD());
        valueHelpDialog.setBasicSearchText("");
        valueHelpDialog.open();
      }.bind(this));
    },

    onAccDocVHOk: function (oEvent) {
      var selectedTokens = oEvent.getParameter("tokens") || [];
      var docMultiInput = this._getCtrl("multiDocNoRange");
      if (docMultiInput) {
        docMultiInput.removeAllTokens();
        selectedTokens.forEach(function (token) {
          var rangeData = token.data("range") || token.data("rangeData");
          var newToken = new Token({ text: this._tokenToPrettyText(token) });
          if (rangeData) newToken.data("range", rangeData);
          docMultiInput.addToken(newToken);
        }.bind(this));
        docMultiInput.setValue("");

        // Ensure output stays disabled after picking doc numbers from VHD until Go
        this._disableTablesUntilGo();
      }
      oEvent.getSource().close();
    },

    onAccDocVHCancel: function (oEvent) {
      oEvent.getSource().close();
    },

    onAccDocVHAfterClose: function (oEvent) {
      var valueHelpDialog = oEvent.getSource();
      if (!valueHelpDialog) return;
      try {
        valueHelpDialog.setTokens([]);
        valueHelpDialog.setBasicSearchText("");
        var table = valueHelpDialog.getTable && valueHelpDialog.getTable();
        if (table) {
          table.clearSelection && table.clearSelection();
          var binding = table.getBinding && table.getBinding("rows");
          if (binding) binding.filter([]);
        }
      } catch (e) { /* ignore */ }
    },

    _createAccDocTable: function () {
      var vhContext = this._vhResolved;
      if (!vhContext) { throw new Error("Value help not initialized"); }

      var resultTable = new UiTable({
        visibleRowCount: 10,
        selectionMode: "MultiToggle",
        enableSelectAll: false
      });

      resultTable.addColumn(new UiColumn({
        label: new Label({ text: "Document Number" }),
        template: new Text({ text: "{" + vhContext.DOC + "}" }),
        width: "14rem"
      }));

      resultTable.setModel(vhContext.model);
      return resultTable;
    },

    _ensureVHBinding: function (resultTable) {
      var vhContext = this._vhResolved;
      if (!resultTable.getBinding("rows")) {
        resultTable.bindRows({
          path: vhContext.path,
          parameters: { select: vhContext.DOC }
        });
      }
    },

    _filterVHTable: function (valueHelpDialog, query) {
      var vhContext = this._vhResolved;
      if (!vhContext) return;
      var resultTable = valueHelpDialog.getTable && valueHelpDialog.getTable();
      if (!resultTable) return;

      this._ensureVHBinding(resultTable);
      var binding = resultTable.getBinding && resultTable.getBinding("rows");
      if (!binding) return;

      var filters = [];
      if (query) filters.push(new Filter(vhContext.DOC, FilterOperator.Contains, query));
      binding.filter(filters);
    },

    _docMI_ToTokensForVHD: function () {
      var docMultiInput = this._getCtrl("multiDocNoRange");
      var tokensForVHD = [];
      if (!docMultiInput) return tokensForVHD;

      (docMultiInput.getTokens() || []).forEach(function (token) {
        var rangeData = token.data("range") || token.data("rangeData");
        if (rangeData) {
          var cloned = new Token({ text: this._rangeToPrettyText(rangeData) });
          cloned.data("range", rangeData);
          tokensForVHD.push(cloned);
        } else {
          var text = token.getText ? token.getText().trim() : "";
          var converted = this._textToRangeToken(text);
          if (converted) tokensForVHD.push(converted);
        }
      }.bind(this));

      var inlineValue = (docMultiInput.getValue && docMultiInput.getValue()) ? docMultiInput.getValue().trim() : "";
      if (inlineValue) {
        var inlineToken = this._textToRangeToken(inlineValue);
        if (inlineToken) tokensForVHD.push(inlineToken);
      }
      return tokensForVHD;
    },

    _textToRangeToken: function (text) {
      if (!text) return null;
      var keyField = (this._vhResolved && this._vhResolved.DOC) || VH_FIELDS.DOC[0];

      var buildToken = function (operation, value1, value2) {
        var rangeData = { exclude: false, operation: operation, keyField: keyField, value1: value1, value2: value2 || "" };
        return new Token({ text: this._rangeToPrettyText(rangeData) }).data("range", rangeData);
      }.bind(this);

      if (text.includes("..")) {
        var parts = text.split(".."), left = parts[0], right = parts[1];
        if (left && right && _isValidBelnrRaw(left) && _isValidBelnrRaw(right)) return buildToken("BT", _pad10(left), _pad10(right));
        if (left && !right && _isValidBelnrRaw(left)) return buildToken("GE", _pad10(left));
        if (!left && right && _isValidBelnrRaw(right)) return buildToken("LE", _pad10(right));
        return null;
      }

      if (_isValidBelnrRaw(text)) return buildToken("EQ", _pad10(text));
      return null;
    },

    _tokenToPrettyText: function (token) {
      var rangeData = token.data("range") || token.data("rangeData");
      if (rangeData) return this._rangeToPrettyText(rangeData);
      return (token.getText && token.getText()) || (token.getKey && token.getKey()) || "";
    },

    _rangeToPrettyText: function (rangeData) {
      switch (rangeData.operation) {
        case "EQ": return rangeData.value1;
        case "BT": return rangeData.value1 + ".." + rangeData.value2;
        case "GE": return rangeData.value1 + "..";
        case "LE": return ".." + rangeData.value1;
        default: return (rangeData.operation + " " + rangeData.value1 + (rangeData.value2 ? "," + rangeData.value2 : ""));
      }
    },

    /* ====================== */
    /* OData Error Handling  */
    /* ====================== */
    _initODataErrorHandling: function () {
      try {
        this._oMessageManager = sap.ui.getCore().getMessageManager();
        this.getView().setModel(this._oMessageManager.getMessageModel(), "message");
        this._oMessageManager.registerObject(this.getView(), true);
      } catch (e) { /* ignore */ }

      var oDefaultModel = this.getView().getModel() || this.getOwnerComponent().getModel();
      var oCompanyModel = this.getOwnerComponent().getModel("companyModel");
      var onFailed = this._onODataRequestFailed.bind(this);

      [oDefaultModel, oCompanyModel].forEach(function (m) {
        if (!m) return;
        m.attachRequestFailed(onFailed);
        m.attachBatchRequestFailed(onFailed);
      });

      // Pick up messages parsed by ODataMessageParser and show backend text
      try {
        if (this._oMessageManager && this._oMessageManager.getMessageModel && !this._mmChangeAttached) {
          this._mmChangeAttached = true;
          var that = this;
          this._oMessageManager.getMessageModel().attachMessageChange(function (oEvt) {
            var aNew = (oEvt.getParameter("newMessages") || []).filter(function (m) {
              return m && m.getType && m.getType() === sap.ui.core.MessageType.Error;
            });
            if (aNew.length) {
              var sTxt = that._getLastBackendMessageText(); // use helper below
              if (sTxt) {
                that._openErrorOnce(sTxt);
              }
            }
          });
        }
      } catch (e) { /* ignore */ }
    },

    _getLastBackendMessageText: function () {
      try {
        var mm = this._oMessageManager || sap.ui.getCore().getMessageManager();
        var mModel = mm && mm.getMessageModel && mm.getMessageModel();
        if (!mModel || !mModel.getProperty) return "";

        var aMsgs = mModel.getProperty("/") || []; // MessageModel root returns array
        // Prefer the latest Error message that is not purely technical
        for (var i = aMsgs.length - 1; i >= 0; i--) {
          var m = aMsgs[i];
          var isErr = (m && m.getType && m.getType() === sap.ui.core.MessageType.Error);
          if (!isErr) continue;

          var sText = (m.getMessage && m.getMessage()) || m.message || "";
          if (typeof sText === "string" && sText.trim()) {
            return sText.trim();
          }
        }
      } catch (e) { /* ignore */ }
      return "";
    },

    _openErrorOnce: function (sText) {
      if (this._errOpen) return;
      this._errOpen = true;
      MessageBox.error(sText || "Request failed.", {
        onClose: function () { this._errOpen = false; }.bind(this)
      });
    },

    _getTopMessageFromMessageManager: function () {
      try {
        var mm = this._oMessageManager || sap.ui.getCore().getMessageManager();
        if (!mm || !mm.getMessageModel) return "";

        var aMsgs = mm.getMessageModel().getData();
        if (!Array.isArray(aMsgs) || !aMsgs.length) return "";

        // Prefer the most recent Error message, else any message
        var err = aMsgs.find(function (m) {
          return (m && m.type === sap.ui.core.MessageType.Error && typeof m.message === "string" && m.message.trim());
        });
        if (err && err.message) return String(err.message).trim();

        var any = aMsgs.find(function (m) {
          return (m && typeof m.message === "string" && m.message.trim());
        });
        return (any && any.message) ? String(any.message).trim() : "";
      } catch (e) {
        return "";
      }
    },

    _onODataRequestFailed: function (oEvent) {
      var p = oEvent.getParameters ? oEvent.getParameters() : {};
      var r = p.response || p.errorobject || {};

      // 1) Start with SAP Gateway/body/header extraction
      var msg = (typeof p.message === "string" && p.message.trim()) ? p.message.trim() : "";
      if (!msg) {
        msg = this._extractGatewayErrorText(r);
      }

      // 2) If the body was an array (ODataMessageParser-style), parse that too
      if ((!msg || /http request failed/i.test(msg)) && r && (r.responseText || r.body)) {
        var raw = r.responseText || r.body || "";
        var arrMsg = this._extractFromJsonArray(raw);
        if (arrMsg) msg = arrMsg;
      }

      // 3) If still generic, **pull from MessageManager** (backend parsed messages)
      if (!msg || /http request failed/i.test(msg) || /^(\d{3}\s)?request failed\.?$/i.test(msg)) {
        var fromMM = this._getLastBackendMessageText();
        if (fromMM) msg = fromMM;
      }

      // 4) Last-resort fallback
      if (!msg) {
        var code = p.statusCode || r.statusCode || "";
        var stxt = p.statusText || r.statusText || "";
        msg = (code ? code + " " : "") + (stxt || "Request failed.");
      }

      try {
        if (this._oMessageManager && sap.ui.core) {
          this._oMessageManager.addMessages(new sap.ui.core.message.Message({
            message: msg,
            type: sap.ui.core.MessageType.Error,
            persistent: false,
            target: "/"
          }));
        }
      } catch (e) { /* ignore */ }

      this._openErrorOnce(msg);
    },

    _extractGatewayErrorText: function (oResponse) {
      try {
        if (!oResponse) return "";
        var headers = this._normalizeHeaders(oResponse.headers || oResponse.responseHeaders || {});
        var raw = oResponse.responseText || oResponse.body || "";
        var ctype = (headers["content-type"] || "").toLowerCase();

        if (oResponse.message && typeof oResponse.message === "string" && oResponse.message.trim()) {
          return oResponse.message.trim();
        }

        var fromHeader = this._extractFromSapMessageHeader(headers);
        if (fromHeader) return fromHeader;

        var fromJson = this._extractFromJsonBody(raw);
        if (fromJson) return fromJson;

        // If body is a JSON array of messages, parse it
        var fromJsonArr = this._extractFromJsonArray(raw);
        if (fromJsonArr) return fromJsonArr;

        if (ctype.includes("multipart/mixed") || (raw && /^--?batch/i.test(raw))) {
          var fromBatch = this._extractFromBatchMultipart(headers, raw);
          if (fromBatch) return fromBatch;
        }

        if (raw && /^\s*<!DOCTYPE|^\s*<html/i.test(raw)) {
          var fromHtml = this._extractFromHtml(raw);
          if (fromHtml) return fromHtml;
        }

        if (raw && raw.trim().startsWith("{")) {
          var fromJson2 = this._extractFromJsonBody(raw);
          if (fromJson2) return fromJson2;
        }

        // Final fallback
        var status = (oResponse.statusCode ? (oResponse.statusCode + " ") : "") + (oResponse.statusText || "");
        return status.trim() || "Request failed.";
      } catch (e) {
        return "Request failed.";
      }
    },

    _normalizeHeaders: function (hdrs) {
      var out = {};
      try {
        Object.keys(hdrs || {}).forEach(function (k) {
          out[String(k).toLowerCase()] = hdrs[k];
        });
      } catch (e) { /* ignore */ }
      return out;
    },

    _extractFromSapMessageHeader: function (headers) {
      try {
        var h = headers["sap-message"];
        if (!h) return "";
        var obj = (typeof h === "string") ? JSON.parse(h) : h;
        var txt = (obj && (obj.message || (obj.value && String(obj.value)))) || "";
        return (txt && txt.trim()) ? txt.trim() : "";
      } catch (e) { return ""; }
    },

    _extractFromJsonBody: function (raw) {
      if (!raw || typeof raw !== "string") return "";
      var trimmed = raw.trim();
      if (!trimmed.startsWith("{")) return "";
      try {
        var o = JSON.parse(trimmed);

        if (o.error) {
          var m = (o.error.message && (o.error.message.value || o.error.message)) || "";
          if (m && typeof m === "string" && m.trim()) return m.trim();
          var det = o.error.innererror && o.error.innererror.errordetails;
          if (Array.isArray(det) && det.length && det[0].message) {
            return String(det[0].message).trim();
          }
        }

        if (typeof o.message === "string" && o.message.trim()) return o.message.trim();
        if (typeof o.Message === "string" && o.Message.trim()) return o.Message.trim();
      } catch (e) { }
      return "";
    },

    _extractFromJsonArray: function (raw) {
      if (!raw || typeof raw !== "string") return "";
      var t = raw.trim();
      if (!t.startsWith("[")) return "";
      try {
        var a = JSON.parse(t);
        if (Array.isArray(a) && a.length) {
          // Find first message-looking entry
          for (var i = 0; i < a.length; i++) {
            var it = a[i] || {};
            var m = it.message || it.Message || it.msg || "";
            if (typeof m === "string" && m.trim()) return m.trim();
            // Some services wrap again {message:{value:"..."}}
            if (it.message && it.message.value && typeof it.message.value === "string") {
              return it.message.value.trim();
            }
          }
        }
      } catch (e) { /* ignore */ }
      return "";
    },

    _extractFromHtml: function (raw) {
      try {
        var m = raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
        if (m && m[1]) {
          var t = m[1].replace(/\s+/g, " ").trim();
          if (t) return t;
        }
        var h1 = raw.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
        if (h1 && h1[1]) {
          var t2 = h1[1].replace(/\s+/g, " ").trim();
          if (t2) return t2;
        }
        var first = raw.replace(/<[^>]+>/g, " ").split(/\r?\n/).map(function (s) { return s.trim(); }).find(Boolean);
        if (first) return first;
      } catch (e) { }
      return "";
    },

    _extractFromBatchMultipart: function (headers, raw) {
      if (!raw || typeof raw !== "string") return "";
      try {
        var ct = (headers["content-type"] || "").toLowerCase();
        var boundary = "";
        var bmatch = ct.match(/boundary="?([^";]+)"?/i);
        if (bmatch && bmatch[1]) {
          boundary = bmatch[1];
        } else {
          var firstLine = (raw.split(/\r?\n/)[0] || "").trim();
          var fm = firstLine.match(/^--+(.+)$/);
          if (fm && fm[1]) boundary = fm[1];
        }
        if (!boundary) return "";

        var delimiter = "--" + boundary;
        var parts = raw.split(delimiter);

        for (var i = 0; i < parts.length; i++) {
          var chunk = parts[i];
          if (!chunk || chunk === "--") continue;

          var idx = chunk.indexOf("\r\n\r\n");
          var sepLen = 4;
          if (idx < 0) { idx = chunk.indexOf("\n\n"); sepLen = 2; }
          var pHeadersRaw = idx >= 0 ? chunk.slice(0, idx) : "";
          var pBody = idx >= 0 ? chunk.slice(idx + sepLen) : chunk;

          var pHeaders = this._parsePartHeaders ? this._parsePartHeaders(pHeadersRaw) : {};

          var pMsg = this._extractFromSapMessageHeader(this._normalizeHeaders(pHeaders));
          if (pMsg) return pMsg;

          var candidate = pBody;
          var jmsg = this._extractFromJsonBody(candidate);
          if (jmsg) return jmsg;
        }
      } catch (e) { }
      return "";
    },

    // ====================== //
    // Variant Management ... //
    // ====================== //
    _wireVariantDirtyMarkers: function () {
      var that = this;
      var aIds = ["fbBukrs", "fbPeriod", "fbYear", "fbDrs", "fbFormat", "multiDocNoRange"];

      aIds.forEach(function (sId) {
        var oCtrl = that.byId(sId);
        if (!oCtrl || !oCtrl.attachEvent) return;
        ["change", "selectionChange", "select", "tokenUpdate", "liveChange"].forEach(function (evt) {
          try { oCtrl.attachEvent(evt, function () { that._oVM && that._oVM.setModified(true); }); } catch (e) { /* ignore */ }
        });
      });

      var oFB = this.byId("fb");
      if (oFB && oFB.attachSearch) {
        oFB.attachSearch(function () { that._oVM && that._oVM.setModified(true); });
      }
    },

    _loadPersistedVM: function () {
      try { return JSON.parse(localStorage.getItem(LS_KEY) || "{}"); }
      catch (e) { return {}; }
    },

    _savePersistedVM: function (m) {
      try { localStorage.setItem(LS_KEY, JSON.stringify(m)); } catch (e) { /* ignore */ }
    },

    _createDefaultPersist: function () {
      return {
        items: [{
          key: "Standard",
          title: "Standard",
          author: "System",
          favorite: true,
          visible: true,
          executeOnSelect: false,
          rename: false,
          changeable: false,
          remove: false,
          sharing: "Public"
        }],
        contentByKey: {
          Standard: {
            fbFormat: "DOM",
            fbDrs: { dateValue: null, secondDateValue: null },
            fbBukrs: "",
            fbPeriod: "",
            fbYear: "",
            multiDocNoRange: []
          }
        },
        defaultKey: "Standard",
        selectedKey: "Standard"
      };
    },

    _migratePersistV2: function (store) {
      if (!store) return { items: [], contentByKey: {}, defaultKey: "Standard", selectedKey: "Standard" };
      store.items = Array.isArray(store.items) ? store.items : [];
      store.contentByKey = store.contentByKey || {};
      Object.keys(store.contentByKey).forEach(function (k) {
        var c = store.contentByKey[k] || {};
        if (!c.fbFormat) c.fbFormat = "DOM";
        if (!c.fbDrs) c.fbDrs = { dateValue: null, secondDateValue: null };
        if (!Array.isArray(c.multiDocNoRange)) c.multiDocNoRange = [];
        store.contentByKey[k] = c;
      });
      return store;
    },

    _getVariantContent: function (sKey) {
      var m = this._loadPersistedVM();
      return (m && m.contentByKey) ? m.contentByKey[sKey] : null;
    },

    _setVariantContent: function (sKey, mContent) {
      var m = this._loadPersistedVM();
      m.items = m.items || [];
      m.contentByKey = m.contentByKey || {};
      m.contentByKey[sKey] = mContent;
      this._savePersistedVM(m);
    },

    _bootVariants: function () {
      var oVM = this._oVM; if (!oVM) return;

      var mPersist = this._loadPersistedVM();
      if (!mPersist.items || !Array.isArray(mPersist.items) || mPersist.items.length === 0) {
        mPersist = this._createDefaultPersist();
      } else {
        mPersist = this._migratePersistV2(mPersist);
      }
      this._savePersistedVM(mPersist);

      (oVM.getItems() || []).slice().forEach(function (it) { oVM.removeItem(it); it.destroy(); });
      mPersist.items.forEach(function (m) {
        oVM.addItem(new VariantItem({
          key: m.key,
          title: m.title,
          author: m.author || "",
          favorite: !!m.favorite,
          visible: m.visible !== false,
          executeOnSelect: !!m.executeOnSelect,
          rename: m.rename !== false,
          changeable: m.changeable !== false,
          remove: m.remove !== false,
          sharing: m.sharing || "Private"
        }));
      });

      // <<< CHANGED: Always start with the Default variant (not the last selected)
      var sDefault = mPersist.defaultKey || "Standard";
      var sSelected = sDefault; // force default on boot/refresh
      oVM.setDefaultKey(sDefault);
      oVM.setSelectedKey(sSelected);

      // Apply the default variant content
      var mState = this._getVariantContent(sSelected);
      if (mState) {
        this._applyPageState(mState);
      }

      // Execute automatically if this variant has executeOnSelect
      var oItem = oVM.getItemByKey(sSelected);
      var bExec = !!(oItem && oItem.getExecuteOnSelect && oItem.getExecuteOnSelect());
      if (bExec) {
        this.onFBSearch();              // <<< CHANGED: auto-execute on boot when default is flagged
      } else {
        // keep output disabled until user presses Go
        this._setTablesOverlay(true, true);
        this._syncTableVisibilityByFormat();
        this._scheduleLayoutFix();
      }

      // Persist that we started with default (optional, to keep store consistent)
      mPersist.selectedKey = sSelected; // <<< CHANGED: write back default as selected
      this._savePersistedVM(mPersist);

      oVM.setModified(false);
    },

    onSave: function (oEvent) {
      var p = oEvent.getParameters();
      var store = this._loadPersistedVM();

      // Support both 'execute' and 'executeOnSelection' param names
      var bExecFlag = !!(p.execute || p.executeOnSelection);  // <<< CHANGED

      if (p.overwrite) {
        // Overwrite existing with current page state
        this._setVariantContent(p.key, this._collectPageState());
        // update item props (executeOnSelect) in store as well
        (store.items || []).forEach(function (it) {
          if (it.key === p.key) { it.executeOnSelect = bExecFlag; }
        });
        this._savePersistedVM(store);
        this._oVM.setModified(false);
        return;
      }

      // Create new
      var sNewKey = "key_" + Date.now();
      var oItem = new VariantItem({
        key: sNewKey,
        title: p.name || ("View " + sNewKey),
        executeOnSelect: bExecFlag,
        author: "user",
        changeable: true,
        remove: true,
        favorite: true,
        visible: true,
        rename: true,
        sharing: p.public ? "Public" : "Private"
      });
      this._oVM.addItem(oItem);

      store.items = store.items || [];
      store.items.push({
        key: sNewKey,
        title: oItem.getTitle(),
        author: "user",
        favorite: true,
        visible: true,
        executeOnSelect: bExecFlag,
        rename: true,
        changeable: true,
        remove: true,
        sharing: oItem.getSharing ? oItem.getSharing() : (p.public ? "Public" : "Private")
      });

      store.contentByKey = store.contentByKey || {};
      store.contentByKey[sNewKey] = this._collectPageState();

      if (p.def) {
        this._oVM.setDefaultKey(sNewKey);
        store.defaultKey = sNewKey;
      }
      store.selectedKey = sNewKey;

      this._savePersistedVM(store);
      this._oVM.setSelectedKey(sNewKey);
      this._oVM.setModified(false);
    },

    _ensureValidSelectedVariant: function (store) {
      if (!this._oVM) return "Standard";
      store.items = store.items || [];

      var remainingKeys = new Set(store.items.map(function (it) { return it.key; }));
      var desiredSel = store.selectedKey;
      var defKey = store.defaultKey || "Standard";

      if (!desiredSel || !remainingKeys.has(desiredSel)) {
        if (defKey && remainingKeys.has(defKey)) {
          desiredSel = defKey;
        } else if (remainingKeys.has("Standard")) {
          desiredSel = "Standard";
        } else {
          desiredSel = store.items.length ? store.items[0].key : "";
        }
      }

      if (desiredSel) {
        this._oVM.setSelectedKey(desiredSel);
        var mState = this._getVariantContent(desiredSel);
        if (mState) {
          this._applyPageState(mState);

          // Decide execute or overlay based on executeOnSelect
          var oItem = this._oVM.getItemByKey(desiredSel);
          var bExec = !!(oItem && oItem.getExecuteOnSelect && oItem.getExecuteOnSelect());
          if (bExec) {
            this.onFBSearch();
          } else {
            this._setTablesOverlay(true, true);
            this._syncTableVisibilityByFormat();
            this._scheduleLayoutFix();
          }
        }
      } else {
        this._oVM.setSelectedKey("");
      }

      store.selectedKey = desiredSel;
      this._savePersistedVM(store);
      this._oVM.setModified(false);

      return desiredSel;
    },

    onManage: function (oEvent) {
      var p = oEvent.getParameters();
      var store = this._loadPersistedVM();
      store.items = store.items || [];
      store.contentByKey = store.contentByKey || {};

      (p.deleted || []).forEach(function (key) {
        var it = this._oVM.getItemByKey(key);
        if (it) { this._oVM.removeItem(it); it.destroy(); }
        store.items = (this._oVM.getItems() || []).map(function (oIt) {
          return {
            key: oIt.getKey(),
            title: oIt.getTitle(),
            author: oIt.getAuthor ? oIt.getAuthor() : "",
            favorite: !!(oIt.getFavorite && oIt.getFavorite()),
            visible: oIt.getVisible !== false ? oIt.getVisible() : true,
            executeOnSelect: !!(oIt.getExecuteOnSelect && oIt.getExecuteOnSelect()),
            rename: oIt.getRename !== false ? oIt.getRename() : true,
            changeable: oIt.getChangeable !== false ? oIt.getChangeable() : true,
            remove: oIt.getRemove !== false ? oIt.getRemove() : true,
            sharing: oIt.getSharing ? oIt.getSharing() : "Private"
          };
        });
        delete store.contentByKey[key];
      }.bind(this));

      if (Object.prototype.hasOwnProperty.call(p, "def")) {
        var sDef = p.def || "Standard";
        this._oVM.setDefaultKey(sDef);
        store.defaultKey = sDef;
      }

      store.items = (this._oVM.getItems() || []).map(function (oIt) {
        return {
          key: oIt.getKey(),
          title: oIt.getTitle(),
          author: oIt.getAuthor ? oIt.getAuthor() : "",
          favorite: !!(oIt.getFavorite && oIt.getFavorite()),
          visible: oIt.getVisible !== false ? oIt.getVisible() : true,
          executeOnSelect: !!(oIt.getExecuteOnSelect && oIt.getExecuteOnSelect()),
          rename: oIt.getRename !== false ? oIt.getRename() : true,
          changeable: oIt.getChangeable !== false ? oIt.getChangeable() : true,
          remove: oIt.getRemove !== false ? oIt.getRemove() : true,
          sharing: oIt.getSharing ? oIt.getSharing() : "Private"
        };
      });

      this._ensureValidSelectedVariant(store);

      // Keep current grey-out state until user presses Go again
    },

    onSelect: function (oEvent) {
      var sKey = oEvent.getParameter("key");
      var mState = this._getVariantContent(sKey);

      if (sKey === "Standard") {
        mState = {
          fbFormat: "DOM",
          fbDrs: { dateValue: null, secondDateValue: null },
          fbBukrs: "",
          fbPeriod: "",
          fbYear: "",
          multiDocNoRange: []
        };
      }

      if (mState) {
        this._applyPageState(mState);

        // Ensure Accounting Document input + VHD are cleared when returning to Standard
        if (sKey === "Standard") {
          this._clearDocNoInputAndVHD();
        }

        // <<< CHANGED: Execute automatically if variant has Execute on Selection
        var oItem = this._oVM.getItemByKey(sKey);
        var bExec = !!(oItem && oItem.getExecuteOnSelect && oItem.getExecuteOnSelect());
        if (bExec) {
          this.onFBSearch();
        } else {
          // Grey out both tables until user presses Go
          this._setTablesOverlay(true, true);
          this._syncTableVisibilityByFormat();
          this._scheduleLayoutFix();
        }
      }

      var p = this._loadPersistedVM();
      p.selectedKey = sKey;
      this._savePersistedVM(p);
      this._oVM.setModified(false);
    },

    _collectPageState: function () {
      var oFormat = this.byId("fbFormat");
      var oDrs = this.byId("fbDrs");
      var oBukrs = this.byId("fbBukrs");
      var oPeriod = this.byId("fbPeriod");
      var oYear = this.byId("fbYear");
      var oDocMI = this.byId("multiDocNoRange");
      var oUI = this.getView().getModel("ui");

      var selKey = (oFormat && oFormat.getSelectedKey) ? (oFormat.getSelectedKey() || "") : "";
      var safeKey = selKey || (oUI && oUI.getProperty("/fileFormat")) || "DOM";

      return {
        fbFormat: safeKey,
        fbDrs: {
          dateValue: oDrs && oDrs.getDateValue ? oDrs.getDateValue() : null,
          secondDateValue: oDrs && oDrs.getSecondDateValue ? oDrs.getSecondDateValue() : null
        },
        fbBukrs: oBukrs ? oBukrs.getValue() : "",
        fbPeriod: oPeriod ? oPeriod.getValue() : "",
        fbYear: oYear ? oYear.getValue() : "",
        multiDocNoRange: (oDocMI && oDocMI.getTokens ? oDocMI.getTokens() : []).map(function (t) {
          var r = t.data("range") || t.data("rangeData");
          return r ? { range: r } : { text: t.getText() };
        })
      };
    },

    _applyPageState: function (m) {
      var oFormat = this.byId("fbFormat");
      var oDrs = this.byId("fbDrs");
      var oBukrs = this.byId("fbBukrs");
      var oPeriod = this.byId("fbPeriod");
      var oYear = this.byId("fbYear");
      var oDocMI = this.byId("multiDocNoRange");
      var oUI = this.getView().getModel("ui");

      var mKey = (m && typeof m.fbFormat === "string" && m.fbFormat.trim()) ? m.fbFormat.trim() : "";
      var currentKey = (oUI && oUI.getProperty("/fileFormat")) || "";
      var safeKey = mKey || currentKey || "DOM";

      if (oFormat) {
        if (oFormat.getSelectedKey && oFormat.getSelectedKey() !== safeKey) {
          oFormat.setSelectedKey(safeKey);
        }
      }
      if (oUI) {
        oUI.setProperty("/fileFormat", safeKey);
        oUI.setProperty("/isExport", safeKey === "EXP");
      }

      if (oDrs && m.fbDrs) {
        oDrs.setDateValue(m.fbDrs.dateValue ? new Date(m.fbDrs.dateValue) : null);
        oDrs.setSecondDateValue(m.fbDrs.secondDateValue ? new Date(m.fbDrs.secondDateValue) : null);
      }

      if (oBukrs && m.fbBukrs !== undefined) oBukrs.setValue(m.fbBukrs);
      if (oPeriod && m.fbPeriod !== undefined) oPeriod.setValue(m.fbPeriod);
      if (oYear && m.fbYear !== undefined) oYear.setValue(m.fbYear);

      if (oDocMI && Array.isArray(m.multiDocNoRange)) {
        oDocMI.removeAllTokens();
        m.multiDocNoRange.forEach(function (e) {
          if (e.range) {
            var tok = new Token({ text: this._rangeToPrettyText(e.range) });
            tok.data("range", e.range);
            oDocMI.addToken(tok);
          } else if (e.text) {
            oDocMI.addToken(new Token({ text: e.text }));
          }
        }.bind(this));
      }
      this._oVM && this._oVM.setModified(false);
    },

    /* ====================== */
    /* Clear DocNo input & VHD on Standard                    */
    /* ====================== */
    _clearDocNoInputAndVHD: function () {
      // 1) Clear the MultiInput on the page
      var oDocMI = this._getCtrl("multiDocNoRange");
      if (oDocMI) {
        oDocMI.removeAllTokens();
        if (typeof oDocMI.setValue === "function") {
          oDocMI.setValue("");
        }
        // keep output disabled until user presses Go again
        if (typeof this._disableTablesUntilGo === "function") {
          this._disableTablesUntilGo();
        }
      }

      // 2) If VHD is already created, clear its token buffer and UI bits too
      if (this._pAccDocVHD && typeof this._pAccDocVHD.then === "function") {
        this._pAccDocVHD.then(function (valueHelpDialog) {
          if (!valueHelpDialog) return;
          try {
            if (typeof valueHelpDialog.setTokens === "function") {
              valueHelpDialog.setTokens([]);
            }
            if (typeof valueHelpDialog.setBasicSearchText === "function") {
              valueHelpDialog.setBasicSearchText("");
            }
            var table = valueHelpDialog.getTable && valueHelpDialog.getTable();
            if (table) {
              table.clearSelection && table.clearSelection();
              var binding = table.getBinding && table.getBinding("rows");
              if (binding) {
                binding.filter([]);
              }
            }
          } catch (e) { /* no-op */ }
        }.bind(this));
      }
    }
  });
});