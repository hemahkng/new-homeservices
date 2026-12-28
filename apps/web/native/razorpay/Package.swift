// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "HsRazorpay",
    platforms: [.iOS(.v16)],
    products: [
        .library(name: "HsRazorpay", targets: ["HsRazorpayPlugin"])
    ],
    dependencies: [
        .package(name: "capacitor-ios", path: "../../projects/customer/ios/App/CapApp-SPM/symlinks/capacitor-ios"),
        .package(url: "https://github.com/razorpay/razorpay-pod.git", from: "1.5.6")
    ],
    targets: [
        .target(
            name: "HsRazorpayPlugin",
            dependencies: [
                .product(name: "Capacitor", package: "capacitor-ios"),
                .product(name: "RazorpayCheckout", package: "razorpay-pod")
            ],
            path: "ios/Plugin")
    ]
)
