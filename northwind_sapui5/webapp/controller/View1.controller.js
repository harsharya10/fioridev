sap.ui.define([
    "sap/ui/core/mvc/Controller", "sap/ui/model/json/JSONModel", "sap/ui/core/Fragment", "sap/m/Dialog"
], (Controller, JSONModel) => {
    "use strict";
    return Controller.extend("infy.northwindsapui5.controller.View1", {
        onInit() {
            //to get model by component
            var oModel = this.getOwnerComponent().getModel();
            // global scope of the function one way is this
            //var that= this;

            // Read Operation
            oModel.read("/Employees", {
                // urlParameters: {
                //     "$skip": "0",
                //     "$top": "5",
                //     "$orderby":"FirstName asc"
                // },
                success: function (oData) {
                    // create new json model to access odata
                    var oEmpModel = new JSONModel({
                        // properties assign with array of objects
                        "Employees": oData.results
                    });
                    // set the model with name
                    this.getView().setModel(oEmpModel, "EmployeeModel");
                    //global scope of the function seco way is this
                }.bind(this),

                error: function (oError) {

                }.bind(this)

            });
        },

        // onGetData: function () {
        //     //to get model by component
        //     var oModel = this.getOwnerComponent().getModel();
        //     // global scope of the function one way is this
        //     //var that= this;

        //     // Read Operation
        //     oModel.read("/Employees", {
        //         // urlParameters: {
        //         //     "$skip": "0",
        //         //     "$top": "5",
        //         //     "$orderby":"FirstName asc"
        //         // },
        //         success: function (oData) {
        //             // create new json model to access odata
        //             var oEmpModel = new JSONModel({
        //                 // properties assign with array of objects
        //                 "Employees": oData.results
        //             });
        //             // set the model with name
        //             this.getView().setModel(oEmpModel, "EmployeeModel");
        //             //global scope of the function seco way is this
        //         }.bind(this),

        //         error: function (oError) {

        //         }.bind(this)

        //     });

        //     // Create Operation
        //     // var oPayload = {
        //     //     EmployeeID: "996",
        //     //     LastName: "Deepu",
        //     //     FirstName: "Harsh",

        //     // };

        //     // oModel.create("/Employees", oPayload, {
        //     //     success: function (oData, oResponse) {

        //     //     },
        //     //     error: function (oError) {
        //     //         //this.NoOfError = 1;
        //     //     }
        //     // });

        //     // oModel.update("/Employees(EmployeeID = 1)",
        //     //     oPayload, {
        //     //     success: function (oData, oResponse) {

        //     //     }.bind(this),
        //     //     error: function (oError) {

        //     //     }.bind(this)
        //     // });
        //     // oModel.remove("/Employees(EmployeeID=1)",{
        //     //     success: function(oData){

        //     //     },
        //     //     error: function(oError){

        //     //     }
        //     // })

        // },
        onLiveChange: function (oEvent) {
            var sQuery = oEvent.getParameter("newValue");

            // Example: filter a list dynamically as the user types
            var oList = this.byId("idList");
            var oBinding = oList.getBinding("items");

            var aFilters = [];
            if (sQuery) {
                aFilters.push(new sap.ui.model.Filter(
                    "FirstName",                // field in the model
                    sap.ui.model.FilterOperator.Contains,
                    sQuery
                ));
            }

            oBinding.filter(aFilters);
        },

        onSearch: function (oEvent) {
            // Step-1 To fetch the searched value
            var sValue = oEvent.getSource().getValue();
            //Step-2 Get the binding of the list control.
            var oBinding = this.getView().byId("idList").getBinding("items");
            //Step-3 To create filter here
            var oFilter = new sap.ui.model.Filter("FirstName", sap.ui.model.FilterOperator.Contains, sValue);
            oBinding.filter(oFilter);
        },

        onSort: function (oEvent) {
            //Step-1 Get the binding of the list control.
            var oBinding = this.getView().byId("idList").getBinding("items");
            //Step-2 Create a sorter 
            var oSorter = new sap.ui.model.Sorter("FirstName", false, false);
            //step-3 pass the sorter to the binding
            oBinding.sort(oSorter);
        },

        onGoToView2: function () {
            var oRouter = sap.ui.core.UIComponent.getRouterFor(this);
            oRouter.navTo("View2");
        },

        onListItemPress: function (oEvent) {
            var oSelectedItem = oEvent.getSource().getBindingContext("EmployeeModel").getObject();
            this.getOwnerComponent().getModel("EmployeeModel").setProperty("/EmpDetail", [oSelectedItem]);
            var oRouter = sap.ui.core.UIComponent.getRouterFor(this);
            oRouter.navTo("View2", {
                EmpId: oSelectedItem.EmployeeID
            });
        },

        copyDialogButton: function (oEvent) {
            // Create once, reuse later
            if (!this.oDialog) {
                this.oDialog = sap.ui.xmlfragment(
                    this.getView().getId(),                 
                    "infy.northwindsapui5.fragment.copyDialog",
                    this                                    
                );
                this.getView().addDependent(this.oDialog);  
            }
            this.oDialog.open();                              
        },

        idCloseButton: function (oEvent) {
            if (this.oDialog) {
                this.oDialog.close();
            }
        },

    });
});




