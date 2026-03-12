sap.ui.define([

],
    function () {
        'use strict'
        return {
            getActiveIcon: function (sValue) {
                if (sValue === true) {
                    return 'sap-icon://accept';

                } else if (sValue === "O") {
                    return 'sap-icon://trend-down';
                }
                else {
                    return 'sap-icon://decline';
                }
            },
            getColor: function (sValue) {
                if (sValue === true) {
                    return 'green';

                } else if (sValue === "O") {
                    return 'blue';
                } else {
                    return 'red';
                }
            }
        };
    });