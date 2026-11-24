import * as XLSX from "xlsx";

export const downloadSampleInventoryTemplate = (format: "xlsx" | "csv" = "xlsx") => {
  const headers = [
    "Product Name",
    "Product Type",
    "Parent SKU",
    "Variation Name",
    "Size",
    "Color",
    "SKU",
    "Primary Category",
    "Subcategory",
    "Brand",
    "UOM",
    "Purchase Price",
    "Retail Price",
    "Discount",
    "Stock Units",
    "Min Stock Alert",
    "Global BarCode",
    "Batch Number",
    "Expiry Date",
    "Product Images",
    "MetaData",
  ];

  const sampleRows = [
    // Simple Product Example
    [
      "Panadol Extra 500mg (100 Tabs)",
      "simple",
      "",
      "",
      "",
      "",
      "MED-001",
      "Medicines",
      "Pain Relief",
      "GSK",
      "box",
      "115.00",
      "150.00",
      "0",
      "42",
      "10",
      "8901234567890",
      "LOT-9921A",
      "2027-12-31",
      "https://images.unsplash.com/photo-1584308666744-24d5c474f2ae?w=300",
      '{"pack_size":"100 Tablets","strength":"500mg"}',
    ],
    // Variable Product Parent Row
    [
      "Classic Cotton T-Shirt",
      "variable",
      "",
      "",
      "",
      "",
      "TSHIRT-001",
      "Clothing",
      "Apparel",
      "GeFlow Wear",
      "piece",
      "10.00",
      "25.00",
      "0",
      "0",
      "5",
      "",
      "",
      "",
      "",
      '{"fabric":"100% Cotton"}',
    ],
    // Child Variation Rows attached to TSHIRT-001
    [
      "Classic Cotton T-Shirt",
      "variation",
      "TSHIRT-001",
      "Small / Black",
      "Small",
      "Black",
      "TSHIRT-001-S-BLK",
      "Clothing",
      "Apparel",
      "GeFlow Wear",
      "piece",
      "10.00",
      "25.00",
      "0",
      "15",
      "5",
      "8901234567901",
      "",
      "",
      "",
      "",
    ],
    [
      "Classic Cotton T-Shirt",
      "variation",
      "TSHIRT-001",
      "Medium / Black",
      "Medium",
      "Black",
      "TSHIRT-001-M-BLK",
      "Clothing",
      "Apparel",
      "GeFlow Wear",
      "piece",
      "10.00",
      "25.00",
      "0",
      "20",
      "5",
      "8901234567902",
      "",
      "",
      "",
      "",
    ],
    [
      "Classic Cotton T-Shirt",
      "variation",
      "TSHIRT-001",
      "Large / Black",
      "Large",
      "Black",
      "TSHIRT-001-L-BLK",
      "Clothing",
      "Apparel",
      "GeFlow Wear",
      "piece",
      "11.00",
      "28.00",
      "0",
      "10",
      "5",
      "8901234567903",
      "",
      "",
      "",
      "",
    ],
    [
      "Classic Cotton T-Shirt",
      "variation",
      "TSHIRT-001",
      "Medium / White",
      "Medium",
      "White",
      "TSHIRT-001-M-WHT",
      "Clothing",
      "Apparel",
      "GeFlow Wear",
      "piece",
      "10.00",
      "25.00",
      "0",
      "5",
      "5",
      "8901234567904",
      "",
      "",
      "",
      "",
    ],
  ];

  if (format === "csv") {
    let csv = headers.map((h) => `"${h}"`).join(",") + "\n";
    for (const r of sampleRows) {
      csv += r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",") + "\n";
    }
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "geflow_sample_inventory_template.csv";
    a.click();
    URL.revokeObjectURL(url);
  } else {
    const ws = XLSX.utils.aoa_to_sheet([headers, ...sampleRows]);
    ws["!cols"] = headers.map(() => ({ wch: 20 }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Inventory Template");
    XLSX.writeFile(wb, "geflow_sample_inventory_template.xlsx");
  }
};
