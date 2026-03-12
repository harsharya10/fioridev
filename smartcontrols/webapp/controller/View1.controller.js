sap.ui.define([
    "sap/ui/core/mvc/Controller"
], function (Controller) {
    "use strict";

    return Controller.extend("infy.smartcontrols.controller.View1", {

        onInit: function () {
            // Your sample binding (kept)
            this.getView().byId("smartForm").bindElement("/Products(2)");
            // If you need to ensure model is ready here, you can also:
            // this.getView().getModel().metadataLoaded().then(() => {});
        },

        /**
         * Hooked to SmartFilterBar 'initialise' event in XML:
         * <smartFilterBar:SmartFilterBar initialise=".onSFBInit" ... />
         */
        // onSFBInit: function (oEvent) {
        //     var oSFB = oEvent.getSource();
        //     var oModel = this.getView().getModel(); // ODataModel V2 expected

        //     // Wait for metadata to be available
        //     oModel.metadataLoaded().then(function () {
        //         var sPath;

        //         // Try different key shapes safely
        //         try {
        //             // Case 1: EmployeeID is Edm.String
        //             sPath = oModel.createKey("/Employees", { EmployeeID: "1" });
        //         } catch (e1) {
        //             try {
        //                 // Case 2: EmployeeID is Edm.Int32
        //                 sPath = oModel.createKey("/Employees", { EmployeeID: 1 });
        //             } catch (e2) {
        //                 // Case 3: The key property might be 'ID'
        //                 sPath = oModel.createKey("/Employees", { ID: 1 });
        //             }
        //         }

        //         // Read the entity by key and apply the value to the SmartFilterBar
        //         oModel.read(sPath, {
        //             success: function (oData) {
        //                 var sEmp =
        //                     (oData && oData.EmployeeID != null) ? String(oData.EmployeeID) :
        //                         (oData && oData.ID != null) ? String(oData.ID) :
        //                             "1";

        //                 applyToSFB(oSFB, sEmp);
        //             },
        //             error: function () {
        //                 // If the read fails, still prefill "1" so user can see a default
        //                 applyToSFB(oSFB, "1");
        //             }
        //         });
        //     });

        //     function applyToSFB(oSmartFilterBar, sEmployeeId) {
        //         // Use items[] for token/value-help fields. If your field is a plain input,
        //         // you can use { value: sEmployeeId } instead.
        //         oSmartFilterBar.setFilterData({
        //             EmployeeID: {
        //                 items: [{ key: sEmployeeId, text: sEmployeeId }]
        //             }
        //         }, /* bReplace */ true);

        //         // If you want to trigger a search automatically after prefill:
        //         // oSmartFilterBar.search();
        //     }
        // }

    });
});
