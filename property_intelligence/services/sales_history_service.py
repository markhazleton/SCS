from __future__ import annotations

import pandas as pd


class SalesHistoryService:
    def normalize(self, sales: pd.DataFrame, parcels: pd.DataFrame) -> pd.DataFrame:
        frame = sales.copy()
        if "square_footage" not in parcels.columns:
            parcels = parcels.assign(square_footage=pd.NA)
        frame["sale_date"] = pd.to_datetime(frame["sale_date"], errors="coerce")
        frame["sale_price"] = pd.to_numeric(frame["sale_price"], errors="coerce")
        square_footage = parcels[["parcel_id", "square_footage"]].drop_duplicates()
        frame = frame.merge(square_footage, on="parcel_id", how="left")
        frame["price_per_sqft"] = frame["sale_price"] / frame["square_footage"].replace({0: pd.NA})
        frame = frame.sort_values(["parcel_id", "sale_date"])
        frame["appreciation_rate"] = frame.groupby("parcel_id")["sale_price"].pct_change()
        return frame

    def latest_sales(self, sales: pd.DataFrame) -> pd.DataFrame:
        if sales.empty:
            return pd.DataFrame(columns=["parcel_id", "last_sale_date", "last_sale_price", "last_buyer", "last_seller", "last_appreciation_rate"])
        latest = sales.sort_values("sale_date").groupby("parcel_id", as_index=False).tail(1)
        return latest.rename(
            columns={
                "sale_date": "last_sale_date",
                "sale_price": "last_sale_price",
                "buyer": "last_buyer",
                "seller": "last_seller",
                "appreciation_rate": "last_appreciation_rate",
            }
        )

    def calculate_market_metrics(self, sales: pd.DataFrame, group_column: str) -> pd.DataFrame:
        if sales.empty or group_column not in sales.columns:
            return pd.DataFrame(columns=["market_group", "neighborhood_median_sale_price", "price_per_sqft_average", "days_on_market_average", "housing_inventory"])
        grouped = sales.dropna(subset=[group_column]).groupby(group_column)
        metrics = grouped.agg(
            neighborhood_median_sale_price=("sale_price", "median"),
            price_per_sqft_average=("price_per_sqft", "mean"),
            housing_inventory=("parcel_id", "nunique"),
        ).reset_index()
        metrics.rename(columns={group_column: "market_group"}, inplace=True)
        if "days_on_market" in sales.columns:
            dom = grouped["days_on_market"].mean().reset_index(name="days_on_market_average")
            dom.rename(columns={group_column: "market_group"}, inplace=True)
            metrics = metrics.merge(dom, on="market_group", how="left")
        else:
            metrics["days_on_market_average"] = pd.NA
        return metrics
