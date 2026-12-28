package in.homeservices.razorpay;

import android.content.Intent;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.razorpay.Checkout;
import com.razorpay.CheckoutActivity;
import com.razorpay.ExternalWalletListener;
import com.razorpay.PaymentData;
import com.razorpay.PaymentResultWithDataListener;

/** open(options) → { paymentId, orderId, signature }, or an error when the person closes it or the payment fails. */
@CapacitorPlugin(name = "HsRazorpay")
public class RazorpayPlugin extends Plugin {

    @PluginMethod
    public void open(PluginCall call) {
        Intent intent = new Intent(getActivity(), CheckoutActivity.class);
        intent.putExtra("OPTIONS", call.getData().toString());
        intent.putExtra("FRAMEWORK", "capacitor");
        startActivityForResult(call, intent, "finished");
    }

    @ActivityCallback
    private void finished(PluginCall call, ActivityResult result) {
        if (call == null) return; // Android closed the app meanwhile; the server hears from Razorpay itself
        Checkout.handleActivityResult(
            getActivity(),
            Checkout.RZP_REQUEST_CODE,
            result.getResultCode(),
            result.getData(),
            new PaymentResultWithDataListener() {
                @Override
                public void onPaymentSuccess(String paymentId, PaymentData data) {
                    JSObject r = new JSObject();
                    r.put("paymentId", data.getPaymentId());
                    r.put("orderId", data.getOrderId());
                    r.put("signature", data.getSignature());
                    call.resolve(r);
                }

                @Override
                public void onPaymentError(int code, String response, PaymentData data) {
                    call.reject("not paid", String.valueOf(code));
                }
            },
            new ExternalWalletListener() {
                @Override
                public void onExternalWalletSelected(String wallet, PaymentData data) {
                    call.reject("not paid", "wallet");
                }
            }
        );
    }
}
