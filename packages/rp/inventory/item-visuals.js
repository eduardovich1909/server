'use strict';
// This is a native GTA V Legacy model reference, not a copied asset or a
// fabricated world pickup. The existing durable item keeps the same key.
// Model hash is the GTA joaat of prop_michael_backpack; runtime checks it again.
const FIELD_BACKPACK=Object.freeze({
 itemKey:'field_backpack',model:'prop_michael_backpack',hash:1585260068,
 bone:24818,
 // PR151 actual rear frames on two successive entries showed rightward shift.
 // Adjust the lateral component only; keep proven remaining orientation/depth.
 // New placement still requires comparison inside GTA.
 offset:Object.freeze([0,-0.16,-0.06]),
 rotation:Object.freeze([0,90,175])
});
module.exports={FIELD_BACKPACK};
