sap.ui.define([
    "sap/ui/core/mvc/Controller", "sap/ui/model/json/JSONModel"
], (Controller, JSONModel) => {
    "use strict";

    return Controller.extend("infy.devsplitapp.controller.View1", {
        onInit() {
            var oModel = this.getOwnerComponent().getModel();
            // global scope of the function one way is this
            //var that= this;

            // Read Operation
            oModel.read("/Employees", {

                success: function (oData) {
                    // create new json model to access odata
                    var oEmpModel = new JSONModel({
                        // properties assign with array of objects
                        "Employees": oData.results
                    });
                    // set the model with name
                    this.getOwnerComponent().setModel(oEmpModel, "EmployeeModel");
                    //global scope of the function seco way is this
                }.bind(this),
                error: function (oError) {
                }.bind(this)
            });
        },
        onListItemPress: function (oEvent) {
            var sPath = oEvent.getSource().getBindingContextPath();
            this.getView().byId("idSimpleForm").bindElement({
                path: sPath,
                model: "EmployeeModel"
            });
        }
    });
});