# ==============================================================================
# TVET CDACC LEVEL 6 COMPUTER SCIENCE EXAM
# UNIT CODE: ICT/OS/CS/CR/08/6/A (Understand Artificial Intelligence)
# TASK 2: Alizo Metal Company - Geometric Automation Engine
# ==============================================================================

import math  # Explicitly importing the standard Python Scientific/Math Library

def run_geometry_engine():
    print("==================================================")
    print("      ALIZO METAL COMPANY INDUSTRIAL AUTOMATION   ")
    print("==================================================")
    
    # 1. Variable Declarations and Keyboard Input Hooks (As per Checklist Task 2)
    # Allows the user to provide custom dimensions or pass the diagram's default dimensions
    print("Please confirm structural dimensions below:")
    try:
        length_1 = float(input("Enter Trapezium Top Parallel Side (a) in cm [Diagram = 46]: ") or 46)
        length_2 = float(input("Enter Trapezium Bottom Parallel Side (b) in cm [Diagram = 56]: ") or 56)
        height   = float(input("Enter Trapezium Vertical Height (h) in cm [Diagram = 18]: ") or 18)
        radius   = float(input("Enter Internal Circle Radius (r) in cm [Diagram = 10]: ") or 10)
    except ValueError:
        print("\n[Execution Error] Input mismatch. All inputs must be positive real numbers.")
        return

    # 2. Execution of Spatial Algorithms
    # Calculation of Trapezium Surface Boundaries
    area_trapezium = 0.5 * (length_1 + length_2) * height
    
    # Calculation of Circular Waste Cutting Bounds utilizing scientific module constants
    area_circle = math.pi * math.pow(radius, 2)
    
    # Subtraction boundary calculation logic to isolate the remaining shaded material mass
    area_shaded_part = area_trapezium - area_circle

    # 3. Formal Screen Presentation Layer (Matching required exam structure exactly)
    print("\n--------------------------------------------------")
    print("             PRODUCTION AREA AUDIT DATA           ")
    print("--------------------------------------------------")
    print(f"Area of Trapezium is:...... {area_trapezium:.2f} cm^2")
    print(f"Area of Circle is:........ {area_circle:.2f} cm^2")
    print(f"Area of Shaded Part is:... {area_shaded_part:.2f} cm^2")
    print("==================================================")

if __name__ == "__main__":
    run_geometry_engine()