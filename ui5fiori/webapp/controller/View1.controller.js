sap.ui.define([
  "sap/ui/core/mvc/Controller", "com/infy/ui5fiori/model/formatter", "sap/ui/core/Fragment", "sap/m/MessageToast"
], (Controller, formatter, Fragment, MessageToast) => {
  "use strict";

  return Controller.extend("com.infy.ui5fiori.controller.View1", {
    formatter: formatter,
    onInit() {
      // this.getOwnerComponent().getModel("i18n").getResourceBundle().getText("title");
    },

    // for Dialog Fragment
    onOpenDialog: function () {
      if (!this.oDialog) {
        this.oDialog = sap.ui.xmlfragment("idDialog", "com.infy.ui5fiori.fragment.Dialog", this);
        //to access the view and model
        this.getView().addDependent(this.oDialog);
        this.oDialog.open();
      }
    },

    // for POPOVER action
    // onOpenDialog: function (oEvent) {
    //   if (!this.oDialog) {
    //     this.oDialog = sap.ui.xmlfragment("idDialog", "com.infy.ui5fiori.fragment.Dialog", this);
    //     // to access the view and model
    //     this.getView().addDependent(this.oDialog);
    //   }
    //   this.oDialog.openBy(oEvent.getSource());
    // },

    onDialogPress: function () {
      alert("Hello");
    },

    onClosePress: function () {
      MessageToast.show(" Hello " + sap.ui.core.Fragment.byId("idDialog", "idInput").getValue())
      this.oDialog.close();
    }
  });
});



