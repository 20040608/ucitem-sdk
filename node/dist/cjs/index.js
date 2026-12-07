"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __exportStar = (this && this.__exportStar) || function(m, exports) {
    for (var p in m) if (p !== "default" && !Object.prototype.hasOwnProperty.call(exports, p)) __createBinding(exports, m, p);
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.default = exports.VERSION = exports.DEFAULT_TOLERANCE = exports.HEADER = exports.computeSignature = exports.verifyHeader = exports.constructEvent = exports.Webhook = exports.DEFAULT_BASE_URL = exports.UCItem = void 0;
var client_js_1 = require("./client.js");
Object.defineProperty(exports, "UCItem", { enumerable: true, get: function () { return client_js_1.UCItem; } });
Object.defineProperty(exports, "DEFAULT_BASE_URL", { enumerable: true, get: function () { return client_js_1.DEFAULT_BASE_URL; } });
__exportStar(require("./errors.js"), exports);
var webhooks_js_1 = require("./webhooks.js");
Object.defineProperty(exports, "Webhook", { enumerable: true, get: function () { return webhooks_js_1.Webhook; } });
Object.defineProperty(exports, "constructEvent", { enumerable: true, get: function () { return webhooks_js_1.constructEvent; } });
Object.defineProperty(exports, "verifyHeader", { enumerable: true, get: function () { return webhooks_js_1.verifyHeader; } });
Object.defineProperty(exports, "computeSignature", { enumerable: true, get: function () { return webhooks_js_1.computeSignature; } });
Object.defineProperty(exports, "HEADER", { enumerable: true, get: function () { return webhooks_js_1.HEADER; } });
Object.defineProperty(exports, "DEFAULT_TOLERANCE", { enumerable: true, get: function () { return webhooks_js_1.DEFAULT_TOLERANCE; } });
var version_js_1 = require("./version.js");
Object.defineProperty(exports, "VERSION", { enumerable: true, get: function () { return version_js_1.VERSION; } });
var client_js_2 = require("./client.js");
Object.defineProperty(exports, "default", { enumerable: true, get: function () { return client_js_2.UCItem; } });
