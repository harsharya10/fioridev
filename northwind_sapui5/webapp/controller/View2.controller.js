sap.ui.define([
    "sap/ui/core/mvc/Controller", "sap/m/MessageToast"
], (Controller, MessageToast) => {
    "use strict";
    return Controller.extend("infy.northwindsapui5.controller.View2", {
        onInit() {
            var oRouter = sap.ui.core.UIComponent.getRouterFor(this);
            //oRouter.getRoute("View2").attachMatched(this._onObjectMatched, this);
        },

        // _onObjectMatched: function (oEvent) {
        //     debugger;
        //     var sEmpId = oEvent.getParameter("arguments").EmpId;
        //     var oModel = this.getOwnerComponent().getModel();
        //     var aFilter = [];
        //     var oFilter = new sap.ui.model.Filter("EmployeeID", sap.ui.model.FilterOperator.EQ, sEmpId);
        //     aFilter.push(oFilter);
        //     oModel.read("/Employees", {
        //         filters: aFilter,
        //         success: function (oData) {
        //             // create new json model to access odata
        //             var oEmpModel = new sap.ui.model.json.JSONModel({
        //                 // properties assign with array of objects
        //                 "EmpDetail": oData.results
        //             });
        //             // set the model with name
        //             this.getView().setModel(oEmpModel, "EmpDetailModel");
        //             //global scope of the function seco way is this
        //             debugger;
        //         }.bind(this),

        //         error: function (oError) {

        //         }.bind(this)

        //     });

        // },
        onGoToView1: function () {
            var oRouter = sap.ui.core.UIComponent.getRouterFor(this);
            oRouter.navTo("View1");
        }
    });
});




