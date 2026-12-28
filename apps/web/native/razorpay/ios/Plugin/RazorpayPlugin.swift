import Capacitor
import Foundation
import Razorpay

/// open(options) → { paymentId, orderId, signature }, or an error when the person closes it or the payment fails.
@objc(HsRazorpayPlugin)
public class HsRazorpayPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "HsRazorpayPlugin"
    public let jsName = "HsRazorpay"
    public let pluginMethods: [CAPPluginMethod] = [CAPPluginMethod(name: "open", returnType: CAPPluginReturnPromise)]
    private var call: CAPPluginCall?
    private var checkout: RazorpayCheckout?

    @objc func open(_ call: CAPPluginCall) {
        guard let options = call.options, let key = call.getString("key") else { return call.reject("no key") }
        self.call = call
        DispatchQueue.main.async {
            let checkout = RazorpayCheckout.initWithKey(key, andDelegateWithData: self)
            self.checkout = checkout
            checkout.open(options)
        }
    }
}

extension HsRazorpayPlugin: RazorpayPaymentCompletionProtocolWithData {
    public func onPaymentSuccess(_ paymentId: String, andData response: [AnyHashable: Any]?) {
        call?.resolve([
            "paymentId": paymentId,
            "orderId": response?["razorpay_order_id"] as? String ?? "",
            "signature": response?["razorpay_signature"] as? String ?? "",
        ])
        call = nil
    }

    public func onPaymentError(_ code: Int32, description str: String, andData response: [AnyHashable: Any]?) {
        call?.reject("not paid", String(code))
        call = nil
    }
}
